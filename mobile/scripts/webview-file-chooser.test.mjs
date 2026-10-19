import assert from "node:assert/strict"
import {execFileSync} from "node:child_process"
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import test from "node:test"

// Compile the installed, patched Java methods with small Android boundary fakes.
// No emulator, Android SDK, native build, or permissions on a real device needed.
test("WebView capture permissions always finish, without blocking gallery selection", () => {
  const root = new URL("../node_modules/react-native-webview/android/src/main/java/com/reactnativecommunity/webview/", import.meta.url)
  const chrome = readFileSync(new URL("RNCWebChromeClient.java", root), "utf8")
  const module = readFileSync(new URL("RNCWebViewModuleImpl.java", root), "utf8")
  const section = (source, start, end) => {
    const from = source.indexOf(start)
    const to = source.indexOf(end, from)
    assert.ok(from >= 0 && to > from, `Missing Java section: ${start}`)
    return source.slice(from, to).trim().replace(/@Override\s*$/, "")
  }
  const java = `
import java.io.File;
import java.util.*;
public class WebViewChooserTest {
  interface ValueCallback<T> { void onReceiveValue(T value); }
  interface PermissionListener { boolean onRequestPermissionsResult(int code, String[] permissions, int[] results); }
  interface PermissionAwareActivity { void requestPermissions(String[] permissions, int code, PermissionListener listener); }
  static class Uri {}
  interface Parcelable {}
  static class PackageManager { static final int PERMISSION_GRANTED = 0; }
  static class Manifest { static class permission {
    static final String CAMERA = "camera", RECORD_AUDIO = "audio", ACCESS_FINE_LOCATION = "location";
  }}
  static class PermissionRequest {
    static final String RESOURCE_AUDIO_CAPTURE = "audio", RESOURCE_VIDEO_CAPTURE = "video", RESOURCE_PROTECTED_MEDIA_ID = "protected";
    void grant(String[] permissions) {}
  }
  interface GeoCallback { void invoke(String origin, boolean granted, boolean retain); }
  static class Log { static void w(String tag, String message) {} static void w(String tag, String message, Exception error) {} }
  static class ActivityNotFoundException extends RuntimeException {}
  static class Intent implements Parcelable {
    static final String ACTION_CHOOSER = "chooser", EXTRA_INTENT = "intent", EXTRA_INITIAL_INTENTS = "initial";
    static boolean resolves = true;
    Intent(String action) {}
    void putExtra(String key, Object value) {}
    Object resolveActivity(Object manager) { return resolves ? manager : null; }
  }
  static class Activity implements PermissionAwareActivity {
    int launches, requests;
    boolean failLaunch;
    public void requestPermissions(String[] permissions, int code, PermissionListener listener) { requests++; }
    Object getPackageManager() { return this; }
    void startActivityForResult(Intent intent, int code) {
      if (failLaunch) throw new ActivityNotFoundException();
      launches++;
    }
  }
  static class Context {
    boolean cameraGranted;
    Activity activity = new Activity();
    RNCWebViewModule module = new RNCWebViewModule(this);
    Activity getCurrentActivity() { return activity; }
    <T> T getNativeModule(Class<T> type) { return type.cast(module); }
  }
  static class ContextCompat {
    static int checkSelfPermission(Context context, String permission) { return context.cameraGranted ? 0 : -1; }
  }
  static class WebView {}
  static class RNCWebView extends WebView {
    Context context = new Context();
    Context getThemedReactContext() { return context; }
  }
  static class WebChromeClient { static class FileChooserParams {
    static final int MODE_OPEN_MULTIPLE = 1;
    boolean capture;
    FileChooserParams(boolean capture) { this.capture = capture; }
    String[] getAcceptTypes() { return new String[]{"image/*"}; }
    int getMode() { return 0; }
    boolean isCaptureEnabled() { return capture; }
  }}
  static class RNCWebViewModule {
    static final int PICKER = 1;
    Context mContext;
    ValueCallback<Uri[]> mFilePathCallback;
    File mOutputImage, mOutputVideo;
    RNCWebViewModule(Context context) { mContext = context; }
    boolean needsCameraPermission() { return !mContext.cameraGranted; }
    boolean acceptsImages(String[] types) { return true; }
    boolean acceptsVideo(String[] types) { return false; }
    Intent getPhotoIntent() { return new Intent("camera"); }
    Intent getVideoIntent() { return new Intent("video"); }
    Intent getFileChooserIntent(String[] types, boolean multiple) { return new Intent("gallery"); }
    boolean startPhotoPickerIntent(ValueCallback<Uri[]> callback, String[] types, boolean multiple, boolean capture) {
      return startPhotoPickerIntent(types, multiple, callback, capture);
    }
    ${section(module, "public boolean startPhotoPickerIntent(final String[]", "public void setDownloadRequest")}
  }
  static class Chrome extends WebChromeClient {
    static final int COMMON_PERMISSION_REQUEST = 3;
    RNCWebView mWebView = new RNCWebView();
    boolean permissionsRequestShown;
    List<String> pendingPermissions = new ArrayList<>();
    ValueCallback<Boolean> fileChooserPermissionCallback;
    PermissionRequest permissionRequest;
    List<String> grantedPermissions;
    GeoCallback geolocationPermissionCallback;
    String geolocationPermissionOrigin;
    PermissionAwareActivity getPermissionAwareActivity() {
      if (mWebView.context.activity == null) throw new IllegalStateException();
      return mWebView.context.activity;
    }
    ${section(chrome, "private synchronized void requestPermissions(", "private PermissionListener webviewPermissionsListener")}
    ${section(chrome, "private PermissionListener webviewPermissionsListener", "protected void openFileChooser")}
    ${section(chrome, "public boolean onShowFileChooser(", "public void onHostResume()")}
    ${section(chrome, "public void onHostDestroy()", "protected ViewGroup getRootView()")}
    int completed;
    void pick(boolean capture) {
      onShowFileChooser(mWebView, result -> completed++, new WebChromeClient.FileChooserParams(capture));
    }
    void reply(String[] permissions, int[] results) {
      for (int i = 0; i < permissions.length && i < results.length; i++)
        if (permissions[i].equals("camera")) mWebView.context.cameraGranted = results[i] == 0;
      webviewPermissionsListener.onRequestPermissionsResult(3, permissions, results);
    }
    int launches() { return mWebView.context.activity.launches; }
    void cameraReply(int result) { reply(new String[]{"camera"}, new int[]{result}); }
  }
  public static void main(String[] args) {
    Context context = new Context(); int[] completions = {0};
    context.module.startPhotoPickerIntent(new String[]{"image/*"}, false, result -> completions[0]++, true);
    assert completions[0] == 1 && context.module.mFilePathCallback == null : "capture without permission must release callback";
    Chrome c = new Chrome(); c.pick(false);
    assert c.launches() == 1 && c.mWebView.context.activity.requests == 0 : "gallery must not request camera";
    c = new Chrome(); c.pick(true);
    assert c.launches() == 0 && c.completed == 0 && c.mWebView.context.activity.requests == 1 : "prompt before capture";
    c.cameraReply(0); assert c.launches() == 1 && c.completed == 0 : "grant launches capture once";
    c = new Chrome(); c.pick(true); c.cameraReply(-1);
    assert c.completed == 1 : "denial must cancel";
    c.pick(false); assert c.launches() == 1 : "gallery after denial";
    c = new Chrome(); c.pick(true); c.reply(new String[]{}, new int[]{});
    assert c.completed == 1 : "dismissal must cancel";
    c = new Chrome(); c.pick(true); c.reply(new String[]{"camera"}, new int[]{});
    assert c.completed == 1 : "empty result must not index past the array";
    c = new Chrome(); c.permissionsRequestShown = true; c.pick(true);
    c.reply(new String[]{"audio"}, new int[]{0});
    assert c.completed == 0 && c.launches() == 0 : "unrelated permission must not consume capture";
    c.cameraReply(0); assert c.launches() == 1;
    c = new Chrome(); c.permissionsRequestShown = true; c.pick(true);
    c.reply(new String[]{}, new int[]{});
    assert c.completed == 0 && c.launches() == 0 : "unrelated dismissal must not consume queued capture";
    c.cameraReply(0); assert c.launches() == 1;
    Chrome reentrant = new Chrome();
    reentrant.onShowFileChooser(reentrant.mWebView, result -> reentrant.pick(true), new WebChromeClient.FileChooserParams(true));
    boolean finished = reentrant.webviewPermissionsListener.onRequestPermissionsResult(3, new String[]{"camera"}, new int[]{-1});
    assert !finished && reentrant.permissionsRequestShown : "reentrant permission request must retain its listener";
    c = new Chrome(); c.pick(true); c.onHostDestroy(); c.cameraReply(0);
    assert c.completed == 1 && c.launches() == 0 : "late grant must not launch destroyed capture";
    c = new Chrome(); c.mWebView.context.activity = null; c.pick(true);
    assert c.completed == 1 : "missing activity during prompt must cancel";
    c = new Chrome(); c.mWebView.context.activity = null; c.pick(false);
    assert c.completed == 1 && c.mWebView.context.module.mFilePathCallback == null;
    c = new Chrome(); Intent.resolves = false; c.pick(false); Intent.resolves = true;
    assert c.completed == 1 && c.mWebView.context.module.mFilePathCallback == null : "unresolved launch must release callback";
    c.pick(false); assert c.launches() == 1 : "gallery after failed launch";
    c = new Chrome(); c.mWebView.context.activity.failLaunch = true; c.pick(false);
    assert c.completed == 1 && c.mWebView.context.module.mFilePathCallback == null : "launch exception must release callback";
  }
}
`
  const directory = mkdtempSync(join(tmpdir(), "mentra-webview-chooser-"))
  try {
    const file = join(directory, "WebViewChooserTest.java")
    writeFileSync(file, java)
    execFileSync("javac", ["-J-Xmx128m", file], {stdio: "pipe"})
    execFileSync("java", ["-Xmx64m", "-ea", "-cp", directory, "WebViewChooserTest"], {stdio: "pipe"})
  } finally {
    rmSync(directory, {recursive: true, force: true})
  }
})
