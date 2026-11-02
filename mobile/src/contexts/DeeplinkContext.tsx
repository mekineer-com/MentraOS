import * as Linking from "expo-linking"
import * as WebBrowser from "expo-web-browser"
import {usePathname} from "expo-router"
import {FC, ReactNode, createContext, useContext, useEffect, useRef} from "react"
import {AppState} from "react-native"

import {useSplashLoader} from "@/contexts/SplashLoaderProvider"
import mentraAuth from "@/utils/auth/authClient"
import {createDeploymentAuthProvider, deploymentStore, isLocalConsumer} from "@/services/deployment"
import {glassesMicProbe, parseMicProbeParams} from "@mentra/engine"
import {useNavigationStore} from "@/stores/navigation"
import {translate} from "@/i18n"
import showAlert from "@/utils/AlertUtils"

/**
 * adb / zsh often backslash-escapes `&` in a custom-scheme URL. That turns
 * `?seconds=15&a2dp=none` into `?seconds=15\&a2dp=none`, which the URL parser
 * reads as `seconds=15\`. Undo that before matching routes.
 */
function sanitizeDeeplinkUrl(url: string): string {
  return url.replace(/\\&/g, "&").replace(/\\(?=$|[?#])/g, "")
}

/** Returns immediately if the app is already active, otherwise waits for it. */
const waitForActive = (): Promise<void> => {
  if (AppState.currentState === "active") return Promise.resolve()
  return new Promise((resolve) => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        sub.remove()
        resolve()
      }
    })
  })
}

export interface DeepLinkRoute {
  pattern: string
  handler: (url: string, params: Record<string, string>, isCurrent?: () => boolean) => void | Promise<void>
  requiresAuth?: boolean
}

/**
 * Define all deep link routes for the app
 */
const deepLinkRoutes: DeepLinkRoute[] = [
  // Home routes
  {
    pattern: "/",
    handler: (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      // Don't navigate to home without authentication
      // Let the app's index route handle the navigation logic
      nav.replace("/")
    },
    requiresAuth: false, // Let index.tsx handle auth checking
  },
  {
    pattern: "/home",
    handler: (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      nav.replaceAll("/home")
    },
    requiresAuth: true, // Require auth for explicit /home navigation
  },

  // Settings routes
  {
    pattern: "/settings",
    handler: (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      nav.push("/miniapps/settings/main")
    },
    requiresAuth: true,
  },
  {
    pattern: "/miniapps/settings/:section",
    handler: (url: string, params: Record<string, string>) => {
      const {section} = params
      const nav = useNavigationStore.getState()
      // Map section names to actual routes
      const sectionRoutes: Record<string, string> = {
        "profile": "/miniapps/settings/profile",
        "privacy": "/miniapps/settings/privacy",
        "theme": "/miniapps/settings/appearance",
        "change-password": "/miniapps/settings/change-password",
        "data-export": "/miniapps/settings/data-export",
        "dashboard": "/miniapps/settings/dashboard",
        // Test/benchmark route — only useful behind Super Mode.
        "stress-test": "/miniapps/settings/stress-test",
      }

      nav.push(sectionRoutes[section] ?? "/miniapps/settings/main")
    },
    requiresAuth: true,
  },

  // Glasses management routes
  {
    pattern: "/asg/gallery",
    handler: (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      nav.push("/asg/gallery")
    },
    requiresAuth: true,
  },

  // Pairing routes
  {
    pattern: "/pairing/select-glasses",
    handler: async (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      nav.push("/pairing/select-glasses-model")
    },
    requiresAuth: true,
  },
  {
    pattern: "/pairing/wifi-setup",
    handler: (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      nav.push("/wifi/scan")
    },
    requiresAuth: true,
  },

  {
    pattern: "/applet/local",
    handler: async (url: string, params: Record<string, string>, isCurrent?: () => boolean) => {
      const nav = useNavigationStore.getState()
      const routeParams = new URLSearchParams()
      for (const key of ["packageName", "appName", "version", "devUrl", "iconUrl", "devPort"]) {
        const value = params[key]
        if (value) routeParams.set(key, value)
      }

      await waitForActive()
      if (isCurrent && !isCurrent()) return
      nav.push(`/applet/local?${routeParams.toString()}` as any)
    },
    requiresAuth: true,
  },

  // Authentication routes
  {
    pattern: "/auth/start",
    handler: (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      nav.replaceAll("/auth/start")
    },
  },
  {
    pattern: "/auth/callback",
    handler: async (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      const parseAuthParams = (url: string) => {
        const parts = url.split("#")
        if (parts.length < 2) return null
        const paramsString = parts[1]
        const params = new URLSearchParams(paramsString)
        return {
          access_token: params.get("access_token"),
          // Error params (when link is expired/invalid)
          error: params.get("error"),
          error_code: params.get("error_code"),
          error_description: params.get("error_description"),
        }
      }

      // Account OAuth handoff (issue 019): core deep-links ?code=&state= query
      // params (no fragment). Swap the one-time code + in-app PKCE verifier for
      // the V2 session; an intercepted link is useless without the verifier.
      const query = new URLSearchParams(url.split("?")[1]?.split("#")[0] ?? "")
      const handoffCode = params.code ?? query.get("code")
      const handoffState = params.state ?? query.get("state")
      // OAuth redirects may preserve an empty fragment (a trailing #). Query
      // code/state identify the PKCE handoff independently of that fragment.
      if (handoffCode && handoffState) {
        const res = await mentraAuth.completeOAuthHandoff({code: handoffCode, state: handoffState})
        try {
          WebBrowser.dismissBrowser()
        } catch {
          // browser might not be open
        }
        if (res.is_error()) {
          console.error("[LOGIN DEBUG] OAuth handoff failed:", res.error)
          nav.replace(`/auth/start?authError=oauth_failed`)
          return
        }
        nav.setAnimation("none")
        nav.replaceAll("/")
        return
      }

      const authParams = parseAuthParams(url)

      // Check if there's an error in the URL (e.g., expired verification link)
      const authError = authParams?.error_code || authParams?.error
      if (authError) {
        // Navigate to login with the error code so login screen can show the message
        nav.replace(`/auth/start?authError=${encodeURIComponent(authError)}`)
        return
      }

      if (authParams?.access_token) {
        // GoTrue verifies the email before redirecting here. A link's bearer
        // token does not prove this phone intended to sign into that account.
        try {
          WebBrowser.dismissBrowser()
        } catch {
          // The confirmation link may have opened outside an in-app browser.
        }
        nav.setAnimation("none")
        nav.replace("/auth/start")
        return
      }

      // Check if this is an auth callback without tokens
      if (!authParams) {
        // Try checking if user is already authenticated
        const res = await mentraAuth.getSession()
        if (res.is_ok()) {
          const session = res.value
          if (session?.token) {
            nav.replace("/")
          }
        }
      }
    },
  },
  {
    pattern: "/auth/reset-password",
    handler: async (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      // Current recovery uses an emailed code, never a session supplied by a link.
      const fragment = new URLSearchParams(url.split("#")[1] ?? "")
      const error = fragment.get("error_code") || fragment.get("error") || "invalid_reset_link"
      nav.replace(`/auth/start?authError=${encodeURIComponent(error)}`)
    },
  },

  // Dev tooling: glasses LC3 microphone level probe (see engine GlassesMicProbe).
  {
    pattern: "/test/mic-probe",
    handler: async (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      const options = parseMicProbeParams(params)
      const query = new URLSearchParams()
      query.set("seconds", String(Math.round(options.durationMs / 1000)))
      query.set("a2dp", options.a2dp)
      if (options.a2dp === "tone") query.set("level", String(options.toneLevel ?? 0.2))
      if (options.source) query.set("mic", options.source)
      // Start here (after auth) so boot remounts of the screen cannot pin the
      // glasses mic during login or leave an orphaned soak after go-home.
      void glassesMicProbe.start(options)
      nav.push(`/test/mic-probe?${query.toString()}` as any)
    },
    requiresAuth: true,
  },

  // Onboarding routes
  {
    pattern: "/welcome",
    handler: async (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      nav.push("/onboarding/welcome")
    },
  },
  {
    pattern: "/onboarding/welcome",
    handler: async (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      nav.push("/onboarding/welcome")
    },
  },

  // Universal app link routes (for apps.mentra.glass). The /applet/webview
  // target for Cloud V1 apps is gone (Cloud V1 app end-of-life); app links
  // land on the installed app's info screen instead.
  {
    pattern: "/apps/:packageName",
    handler: async (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      const {packageName} = params
      nav.push(`/applet/settings?packageName=${encodeURIComponent(packageName)}`)
    },
    requiresAuth: true,
  },
  {
    pattern: "/apps/:packageName/settings",
    handler: async (url: string, params: Record<string, string>) => {
      const nav = useNavigationStore.getState()
      const {packageName} = params
      nav.push(`/applet/settings?packageName=${encodeURIComponent(packageName)}`)
    },
    requiresAuth: true,
  },
]

interface DeeplinkContextType {
  processUrl: (url: string, initial?: boolean, replayPending?: boolean, isCurrent?: () => boolean) => Promise<void>
  waitForInitialUrl: () => Promise<void>
}

const DeeplinkContext = createContext<DeeplinkContextType>({} as DeeplinkContextType)

export const useDeeplink = () => useContext(DeeplinkContext)

export const DeeplinkProvider: FC<{children: ReactNode}> = ({children}) => {
  const pathname = usePathname()
  const {setSplashEnabled} = useSplashLoader()
  const lastProcessed = useRef({url: null as string | null, time: 0})
  const processingUrls = useRef(new Set<string>())
  const initialUrlReady = useRef<Promise<void> | null>(null)
  const nav = useNavigationStore.getState()
  const config = {
    scheme: "com.mentra",
    host: "apps.mentra.glass",
    routes: deepLinkRoutes,
    authCheckHandler: async () => {
      const deployment = deploymentStore.getActive()
      if (isLocalConsumer(deployment)) return true
      if (deployment.kind === "workspace") {
        return Boolean((await createDeploymentAuthProvider(deployment).getSession())?.accessToken)
      }
      const res = await mentraAuth.getSession()
      if (res.is_error()) {
        return false
      }
      const session = res.value
      if (!session?.token) {
        return false
      }
      return true
    },
    fallbackHandler: (url: string) => {
      console.warn("Unsupported deep link")
      showAlert(translate("common:notAvailable"), translate("common:unsupportedLink"), [
        {text: translate("common:ok")},
      ])
    },
  }

  const handleUrlRaw = async ({url}: {url: string}) => {
    processUrl(url, false)
  }

  const waitForInitialUrl = (): Promise<void> => {
    if (!initialUrlReady.current) {
      initialUrlReady.current = Linking.getInitialURL()
        .then((url) => {
          if (url) void processUrl(url, true)
        })
        .catch((error) => {
          console.error("Error discovering initial deep link:", error)
        })
    }
    return initialUrlReady.current
  }

  useEffect(() => {
    const subscription = Linking.addEventListener("url", handleUrlRaw)
    void waitForInitialUrl()
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    if (pathname !== "/home") return
    let active = true
    void waitForInitialUrl().then(() => {
      if (!active || nav.getCurrentRoute() !== "/home") return
      const pending = nav.getPendingRoute()
      if (!pending) return
      const parsed = new URL(pending.startsWith("/") ? "https://apps.mentra.glass" + pending : pending)
      if (findMatchingRoute(parsed)?.requiresAuth) {
        void processUrl(pending, false, true, () => active && nav.getCurrentRoute() === "/home")
      }
    })
    return () => { active = false }
  }, [pathname])

  const routePathname = (url: URL): string =>
    url.protocol === `${config.scheme}:` && url.host ? `/${url.host}${url.pathname}` : url.pathname

  /**
   * Find matching route for the given URL
   */
  const findMatchingRoute = (url: URL): DeepLinkRoute | null => {
    const pathname = routePathname(url)
    for (const route of config.routes) {
      if (matchesPattern(pathname, route.pattern)) {
        return route
      }
    }

    return null
  }

  /**
   * Check if pathname matches the route pattern
   */
  const matchesPattern = (pathname: string, pattern: string): boolean => {
    // Convert pattern to regex
    // /user/:id -> /user/([^/]+)
    const regexPattern = pattern.replace(/:[^/]+/g, "([^/]+)").replace(/\*/g, ".*")

    const regex = new RegExp(`^${regexPattern}$`)
    return regex.test(pathname)
  }

  const extractParams = (url: URL, pattern: string): Record<string, string> => {
    const params: Record<string, string> = {}

    // Extract path parameters
    const pathParts = routePathname(url).split("/").filter(Boolean)
    const patternParts = pattern.split("/").filter(Boolean)

    for (let i = 0; i < patternParts.length; i++) {
      const patternPart = patternParts[i]
      const pathPart = pathParts[i]

      if (patternPart.startsWith(":")) {
        const paramName = patternPart.slice(1)
        params[paramName] = decodeURIComponent(pathPart || "")
      }
    }

    // Extract query parameters. Trailing `\` is the leftover from an escaped `&`.
    url.searchParams.forEach((value, key) => {
      params[key] = value.replace(/\\+$/g, "")
    })

    return params
  }

  const processUrl = async (url: string, initial: boolean = false, replayPending = false, isCurrent?: () => boolean) => {
    let claimedUrl: string | null = null
    try {
      url = sanitizeDeeplinkUrl(url)
      // ignore expo-dev-deeplinks: (this was causing android to restart the app after hot-reloads twice)
      if (url.includes("expo-development-client")) {
        console.log("DEEPLINK: Ignoring expo-development-client URL")
        return
      }

      // Deduplicate — iOS can fire the same universal link event multiple times,
      // and on cold start both getInitialURL and addEventListener fire for the
      // same URL. Initial calls skip the check but claim the URL so that the
      // duplicate addEventListener call is blocked. A route deferred to startup
      // or sign-in can be consumed immediately, regardless of the dedup window.
      const now = Date.now()
      const authReplay = replayPending && nav.getPendingRoute() === url
      if (processingUrls.current.has(url)) return
      if (!initial && !authReplay && url === lastProcessed.current.url && now - lastProcessed.current.time < 3000) {
        console.log("DEEPLINK: Ignoring duplicate URL")
        return
      }
      lastProcessed.current = {url, time: now}

      const parsedUrl = new URL(url.startsWith("/") ? "https://apps.mentra.glass" + url : url)
      const matchedRoute = findMatchingRoute(parsedUrl)
      if (!matchedRoute) {
        config.fallbackHandler?.(url)
        return
      }

      const currentRoute = nav.getCurrentRoute()
      const setupInProgress = currentRoute === null || currentRoute === "/" ||
        currentRoute.startsWith("/onboarding/") || currentRoute.startsWith("/pairing/")
      if (matchedRoute.requiresAuth && (initial || (!replayPending && setupInProgress))) {
        nav.setPendingRoute(url)
        return
      }

      // Public callbacks still run during startup; protected links wait for Home.
      if (initial) {
        nav.setPendingRoute(url)
        await new Promise((resolve) => setTimeout(resolve, 1000))
        // Respect cancellation or another consumer during the public-link delay.
        if (nav.getPendingRoute() !== url) {
          console.log("DEEPLINK: Pending route was consumed during delay, skipping")
          return
        }
      }

      // Only an explicit pending-route consumer may bypass deduplication.
      // Claim before the asynchronous auth check so concurrent events cannot run it.
      if (processingUrls.current.has(url)) return
      processingUrls.current.add(url)
      claimedUrl = url
      if (nav.getPendingRoute() === url) nav.setPendingRoute(null)

      // small hack since some sources strip the host and we want to put the url into URL object here
      if (url.startsWith("/")) {
        url = parsedUrl.href
      }

      const authed = await config.authCheckHandler()
      if (isCurrent && !isCurrent()) return
      const accountSettings = ["profile", "change-password", "data-export"]
      if (
        isLocalConsumer(deploymentStore.getActive()) &&
        (matchedRoute.pattern.startsWith("/auth/") ||
          (matchedRoute.pattern === "/miniapps/settings/:section" &&
            accountSettings.includes(parsedUrl.pathname.split("/").pop()!)))
      ) {
        console.warn("DEEPLINK: account actions are unavailable for this local profile")
        return
      }

      // Check authentication if required
      if (matchedRoute.requiresAuth && !authed) {
        console.warn("Authentication required for route:", matchedRoute.pattern)
        // Store the URL for after authentication
        nav.setPendingRoute(claimedUrl)
        setTimeout(() => {
          if (isCurrent && !isCurrent()) return
          try {
            nav.replace(deploymentStore.getActive().kind === "workspace" ? "/auth/workspace-signin" : "/auth/start")
          } catch (error) {
            console.warn("Navigation failed, router may not be ready:", error)
          }
        }, 100)
        return
      }

      // Extract parameters from URL
      const params = extractParams(parsedUrl, matchedRoute.pattern)

      try {
        setSplashEnabled(true)
        // OAuth must start its one-time exchange while the browser is still
        // presented. A JS timer can be suspended during that transition.
        await matchedRoute.handler(url, params, isCurrent)
      } catch (error) {
        console.warn("Route handler failed, router may not be ready:", error)
      } finally {
        setSplashEnabled(false)
      }
    } catch (error) {
      console.error("Error handling deep link:", error)
      config.fallbackHandler?.(url)
    } finally {
      if (claimedUrl !== null) processingUrls.current.delete(claimedUrl)
    }
  }

  const contextValue: DeeplinkContextType = {
    processUrl,
    waitForInitialUrl,
  }

  return <DeeplinkContext.Provider value={contextValue}>{children}</DeeplinkContext.Provider>
}
