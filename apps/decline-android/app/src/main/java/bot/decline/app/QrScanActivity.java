package bot.decline.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.RectF;
import android.hardware.Camera;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Gravity;
import android.view.Surface;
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

    private PreviewSurfaceView previewView;
    private ReticleView reticleView;
    private int previewRotation;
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
        root.setBackgroundColor(Color.BLACK);

        // The preview keeps the camera's aspect ratio (4:3 preferred): a
        // SurfaceView must be sized to it or the camera stretches the image
        // to the view bounds and the viewfinder looks warped.
        previewView = new PreviewSurfaceView(this);
        FrameLayout.LayoutParams previewParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        previewParams.gravity = Gravity.CENTER;
        root.addView(previewView, previewParams);

        reticleView = new ReticleView(this);
        root.addView(reticleView, new FrameLayout.LayoutParams(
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
        previewView.getHolder().addCallback(this);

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
        SurfaceHolder holder = previewView.getHolder();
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

    /**
     * Picks the preview size: a 4:3 one (largest under 1440 px wide) so the
     * viewfinder keeps a natural shape on a tall phone screen; falls back to
     * the largest under 1280x960, then to the first supported size.
     */
    private static Camera.Size pickPreviewSize(List<Camera.Size> sizes) {
        if (sizes == null || sizes.isEmpty()) return null;
        Camera.Size fourThree = null;
        Camera.Size fallback = null;
        for (Camera.Size size : sizes) {
            if (size.width > 1440) continue;
            float ratio = (float) size.width / (float) size.height;
            boolean isFourThree = Math.abs(ratio - 4f / 3f) < 0.03f;
            if (isFourThree) {
                if (fourThree == null || size.width * size.height > fourThree.width * fourThree.height) {
                    fourThree = size;
                }
            } else if (size.width <= 1280 && size.height <= 960) {
                if (fallback == null || size.width * size.height > fallback.width * fallback.height) {
                    fallback = size;
                }
            }
        }
        if (fourThree != null) return fourThree;
        if (fallback != null) return fallback;
        return sizes.get(0);
    }

    /** Clockwise preview rotation for the current display rotation. */
    private int displayOrientationFor(int cameraId) {
        Camera.CameraInfo info = new Camera.CameraInfo();
        Camera.getCameraInfo(cameraId, info);
        int degrees = 0;
        switch (getWindowManager().getDefaultDisplay().getRotation()) {
            case Surface.ROTATION_90:
                degrees = 90;
                break;
            case Surface.ROTATION_180:
                degrees = 180;
                break;
            case Surface.ROTATION_270:
                degrees = 270;
                break;
            default:
                degrees = 0;
                break;
        }
        if (info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT) {
            int orientation = (info.orientation + degrees) % 360;
            return (360 - orientation) % 360;
        }
        return (info.orientation - degrees + 360) % 360;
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
            Camera.Size best = pickPreviewSize(params.getSupportedPreviewSizes());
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
            // Portrait window: rotate the preview to match the screen; decoding
            // reads the raw frames and QR detection is rotation independent.
            int displayOrientation = displayOrientationFor(cameraId);
            previewRotation = displayOrientation;
            camera.setDisplayOrientation(displayOrientation);
            // Tell the SurfaceView the aspect ratio to keep so the image is
            // not stretched to the screen shape.
            previewView.setPreviewGeometry(previewWidth, previewHeight, displayOrientation);
            camera.setPreviewDisplay(previewView.getHolder());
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
        final int[] crop = sensorCropRect();
        decodeHandler.post(() -> {
            String text = null;
            try {
                // Decode only what is inside the reticle (falls back to the
                // whole frame while the layout is not measured yet).
                int left = crop != null ? crop[0] : 0;
                int top = crop != null ? crop[1] : 0;
                int regionWidth = crop != null ? crop[2] : width;
                int regionHeight = crop != null ? crop[3] : height;
                PlanarYUVLuminanceSource luminance = new PlanarYUVLuminanceSource(
                        data, width, height, left, top, regionWidth, regionHeight, false);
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

    /**
     * Translates the reticle square (view coordinates) into the camera preview
     * frame (sensor coordinates: landscape, unrotated). Returns
     * {left, top, width, height}, or null while the views are not laid out yet
     * (the caller then decodes the whole frame).
     *
     * The preview SurfaceView is centred in the same parent as the reticle, so
     * a view point maps to the frame by removing that centring offset, dividing
     * by the fit scale and undoing the display rotation.
     */
    private int[] sensorCropRect() {
        if (reticleView == null || previewView == null) return null;
        if (previewWidth <= 0 || previewHeight <= 0) return null;
        int viewWidth = previewView.getWidth();
        int viewHeight = previewView.getHeight();
        int rootWidth = reticleView.getWidth();
        int rootHeight = reticleView.getHeight();
        if (viewWidth <= 0 || viewHeight <= 0 || rootWidth <= 0 || rootHeight <= 0) return null;
        RectF square = reticleView.getFrameRect();
        if (square.isEmpty()) return null;

        float offsetX = (rootWidth - viewWidth) / 2f;
        float offsetY = (rootHeight - viewHeight) / 2f;
        float x0 = Math.max(0f, square.left - offsetX);
        float x1 = Math.min(viewWidth, square.right - offsetX);
        float y0 = Math.max(0f, square.top - offsetY);
        float y1 = Math.min(viewHeight, square.bottom - offsetY);
        if (x1 - x0 < 16f || y1 - y0 < 16f) return null;

        boolean rotated = previewRotation % 180 != 0;
        float displayWidth = rotated ? previewHeight : previewWidth;
        float displayHeight = rotated ? previewWidth : previewHeight;
        float scale = viewWidth / displayWidth;
        if (scale <= 0f) return null;

        float dx0 = clamp(x0 / scale, 0f, displayWidth);
        float dx1 = clamp(x1 / scale, 0f, displayWidth);
        float dy0 = clamp(y0 / scale, 0f, displayHeight);
        float dy1 = clamp(y1 / scale, 0f, displayHeight);
        if (dx1 - dx0 < 16f || dy1 - dy0 < 16f) return null;

        // Display -> sensor: the preview is rotated by previewRotation degrees
        // clockwise for the screen, so the inverse rotation is applied here.
        int left;
        int top;
        int cropWidth;
        int cropHeight;
        switch (previewRotation) {
            case 90:
                left = Math.round(dy0);
                top = Math.round(previewHeight - dx1);
                cropWidth = Math.round(dy1 - dy0);
                cropHeight = Math.round(dx1 - dx0);
                break;
            case 270:
                left = Math.round(previewWidth - dy1);
                top = Math.round(dx0);
                cropWidth = Math.round(dy1 - dy0);
                cropHeight = Math.round(dx1 - dx0);
                break;
            case 180:
                left = Math.round(previewWidth - dx1);
                top = Math.round(previewHeight - dy1);
                cropWidth = Math.round(dx1 - dx0);
                cropHeight = Math.round(dy1 - dy0);
                break;
            default:
                left = Math.round(dx0);
                top = Math.round(dy0);
                cropWidth = Math.round(dx1 - dx0);
                cropHeight = Math.round(dy1 - dy0);
        }
        left = Math.max(0, left) & ~1;
        top = Math.max(0, top) & ~1;
        cropWidth = Math.min(cropWidth, previewWidth - left);
        cropHeight = Math.min(cropHeight, previewHeight - top);
        if (cropWidth < 16 || cropHeight < 16) return null;
        return new int[]{left, top, cropWidth, cropHeight};
    }

    private static float clamp(float value, float min, float max) {
        return Math.max(min, Math.min(max, value));
    }

    /**
     * SurfaceView that keeps the camera preview's aspect ratio (after display
     * rotation) and is centred by the parent. A plain match-parent SurfaceView
     * makes the camera stretch the preview to the screen shape.
     */
    private static final class PreviewSurfaceView extends SurfaceView {
        private int previewWidth;
        private int previewHeight;
        private int displayRotation;

        PreviewSurfaceView(Context context) {
            super(context);
        }

        void setPreviewGeometry(int width, int height, int rotationDegrees) {
            previewWidth = width;
            previewHeight = height;
            displayRotation = rotationDegrees;
            requestLayout();
        }

        @Override
        protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            int maxWidth = MeasureSpec.getSize(widthMeasureSpec);
            int maxHeight = MeasureSpec.getSize(heightMeasureSpec);
            if (previewWidth <= 0 || previewHeight <= 0 || maxWidth <= 0 || maxHeight <= 0) {
                setMeasuredDimension(maxWidth, maxHeight);
                return;
            }
            boolean rotated = displayRotation % 180 != 0;
            float displayWidth = rotated ? previewHeight : previewWidth;
            float displayHeight = rotated ? previewWidth : previewHeight;
            float scale = Math.min(maxWidth / displayWidth, maxHeight / displayHeight);
            setMeasuredDimension(
                    Math.round(displayWidth * scale), Math.round(displayHeight * scale));
        }
    }
}
