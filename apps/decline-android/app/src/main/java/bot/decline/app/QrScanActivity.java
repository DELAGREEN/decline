package bot.decline.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.Camera;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;

import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * QR scanner for the Decline pairing link: the phone camera previews into a
 * SurfaceView, preview frames (NV21) are decoded on a worker thread with the
 * bundled ZXing core jar. No Google Play Services / ML Kit involved, so it
 * works on any device with a camera.
 *
 * Returns the decoded text via {@link #EXTRA_RESULT} (RESULT_OK) or finishes
 * with RESULT_CANCELED.
 */
public class QrScanActivity extends Activity implements SurfaceHolder.Callback, Camera.PreviewCallback {

    public static final String EXTRA_RESULT = "qr_result";
    private static final int REQUEST_CAMERA = 2002;

    private SurfaceView surfaceView;
    private Camera camera;
    private int previewWidth;
    private int previewHeight;
    private HandlerThread decodeThread;
    private Handler decodeHandler;
    private final AtomicBoolean decoding = new AtomicBoolean(false);
    private final MultiFormatReader reader = new MultiFormatReader();
    private boolean finished = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        FrameLayout root = new FrameLayout(this);
        surfaceView = new SurfaceView(this);
        root.addView(surfaceView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        TextView hint = new TextView(this);
        hint.setText(R.string.qr_hint);
        hint.setTextColor(Color.WHITE);
        hint.setTextSize(16f);
        hint.setGravity(Gravity.CENTER);
        hint.setBackgroundColor(0x99000000);
        int pad = Math.round(16 * getResources().getDisplayMetrics().density);
        hint.setPadding(pad, pad, pad, pad);
        FrameLayout.LayoutParams hintParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hintParams.gravity = Gravity.BOTTOM;
        root.addView(hint, hintParams);

        Button cancel = new Button(this);
        cancel.setText(R.string.qr_cancel);
        cancel.setOnClickListener(v -> finishWithCancel());
        FrameLayout.LayoutParams cancelParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cancelParams.gravity = Gravity.TOP | Gravity.END;
        root.addView(cancel, cancelParams);

        setContentView(root);
        surfaceView.getHolder().addCallback(this);

        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.POSSIBLE_FORMATS,
                Collections.singletonList(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        hints.put(DecodeHintType.CHARACTER_SET, "UTF-8");
        reader.setHints(hints);

        decodeThread = new HandlerThread("decline-qr");
        decodeThread.start();
        decodeHandler = new Handler(decodeThread.getLooper());

        if (!hasCameraPermission()) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQUEST_CAMERA);
        }
    }

    private boolean hasCameraPermission() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQUEST_CAMERA) return;
        boolean granted = grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (!granted) {
            Toast.makeText(this, R.string.qr_camera_denied, Toast.LENGTH_LONG).show();
            finishWithCancel();
            return;
        }
        SurfaceHolder holder = surfaceView.getHolder();
        if (holder != null) {
            startCamera(holder);
        }
    }

    private void finishWithCancel() {
        if (finished) return;
        finished = true;
        setResult(RESULT_CANCELED);
        finish();
    }

    private void finishWithResult(String text) {
        if (finished) return;
        finished = true;
        Intent data = new Intent();
        data.putExtra(EXTRA_RESULT, text);
        setResult(RESULT_OK, data);
        finish();
    }

    // ----------------------------------------------------------------- camera

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        if (hasCameraPermission()) {
            startCamera(holder);
        }
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        // Preview restarts on its own after the camera is configured.
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        releaseCamera();
    }

    @Override
    protected void onPause() {
        super.onPause();
        releaseCamera();
    }

    @Override
    protected void onDestroy() {
        releaseCamera();
        if (decodeThread != null) {
            decodeThread.quitSafely();
            decodeThread = null;
        }
        super.onDestroy();
    }

    private static int findBackCamera() {
        int count = Camera.getNumberOfCameras();
        Camera.CameraInfo info = new Camera.CameraInfo();
        for (int index = 0; index < count; index += 1) {
            Camera.getCameraInfo(index, info);
            if (info.facing == Camera.CameraInfo.CAMERA_FACING_BACK) {
                return index;
            }
        }
        return count > 0 ? 0 : -1;
    }

    private void startCamera(SurfaceHolder holder) {
        if (camera != null) return;
        int cameraId = findBackCamera();
        if (cameraId < 0) {
            Toast.makeText(this, R.string.qr_no_camera, Toast.LENGTH_LONG).show();
            finishWithCancel();
            return;
        }
        try {
            camera = Camera.open(cameraId);
            Camera.Parameters params = camera.getParameters();
            List<Camera.Size> sizes = params.getSupportedPreviewSizes();
            Camera.Size best = null;
            if (sizes != null) {
                for (Camera.Size size : sizes) {
                    // Large enough to resolve a QR code, small enough to decode
                    // quickly on a phone.
                    if (size.width <= 1280 && size.height <= 960) {
                        if (best == null || size.width * size.height > best.width * best.height) {
                            best = size;
                        }
                    }
                }
                if (best == null) best = sizes.get(0);
            }
            if (best != null) {
                previewWidth = best.width;
                previewHeight = best.height;
                params.setPreviewSize(previewWidth, previewHeight);
            }
            List<String> focusModes = params.getSupportedFocusModes();
            if (focusModes != null) {
                for (String mode : focusModes) {
                    if (Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE.equals(mode)) {
                        params.setFocusMode(mode);
                        break;
                    }
                }
            }
            params.setPreviewFormat(android.graphics.ImageFormat.NV21);
            camera.setParameters(params);
            // Portrait window: rotate the preview; decoding reads the raw frames
            // and QR detection is rotation independent.
            camera.setDisplayOrientation(90);
            camera.setPreviewDisplay(holder);
            int bufferSize = previewWidth * previewHeight
                    * android.graphics.ImageFormat.getBitsPerPixel(android.graphics.ImageFormat.NV21) / 8;
            camera.addCallbackBuffer(new byte[bufferSize]);
            camera.setPreviewCallbackWithBuffer(this);
            camera.startPreview();
        } catch (Exception error) {
            releaseCamera();
            Toast.makeText(this, R.string.qr_no_camera, Toast.LENGTH_LONG).show();
            finishWithCancel();
        }
    }

    private void releaseCamera() {
        Camera current = camera;
        camera = null;
        if (current != null) {
            try {
                current.setPreviewCallbackWithBuffer(null);
                current.stopPreview();
            } catch (Exception ignored) {
                // already stopped
            }
            try {
                current.release();
            } catch (Exception ignored) {
                // already released
            }
        }
    }

    @Override
    public void onPreviewFrame(byte[] data, Camera source) {
        if (data == null || source == null || previewWidth <= 0 || previewHeight <= 0) return;
        if (finished || !decoding.compareAndSet(false, true)) {
            source.addCallbackBuffer(data);
            return;
        }
        final int width = previewWidth;
        final int height = previewHeight;
        decodeHandler.post(() -> {
            String text = null;
            try {
                PlanarYUVLuminanceSource luminance = new PlanarYUVLuminanceSource(
                        data, width, height, 0, 0, width, height, false);
                Result result = reader.decodeWithState(
                        new BinaryBitmap(new HybridBinarizer(luminance)));
                text = result != null ? result.getText() : null;
            } catch (Exception ignored) {
                // No QR code in this frame (NotFoundException and friends).
            } finally {
                decoding.set(false);
                source.addCallbackBuffer(data);
            }
            final String decoded = text;
            if (decoded != null && !decoded.isEmpty()) {
                runOnUiThread(() -> {
                    if (finished) return;
                    releaseCamera();
                    finishWithResult(decoded);
                });
            }
        });
    }
}
