package bot.decline.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.view.View;

/**
 * Aiming reticle for the QR scanner: the area outside a centred rounded square
 * is dimmed and the square itself is outlined with four corner brackets, so it
 * is obvious where to put the code.
 */
public class ReticleView extends View {

    private final Paint dimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint outlinePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint bracketPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path dimPath = new Path();
    private final Path bracketPath = new Path();
    private final RectF frameRect = new RectF();
    private final float cornerRadius;
    private final float bracketLength;
    private final float bracketStroke;

    public ReticleView(Context context) {
        super(context);
        float density = getResources().getDisplayMetrics().density;
        cornerRadius = 20 * density;
        bracketLength = 46 * density;
        bracketStroke = 7 * density;

        dimPaint.setColor(0x99000000);
        dimPaint.setStyle(Paint.Style.FILL);

        outlinePaint.setColor(0x55FFFFFF);
        outlinePaint.setStyle(Paint.Style.STROKE);
        outlinePaint.setStrokeWidth(Math.max(1f, 2 * density));

        bracketPaint.setColor(Color.WHITE);
        bracketPaint.setStyle(Paint.Style.STROKE);
        bracketPaint.setStrokeWidth(bracketStroke);
        bracketPaint.setStrokeCap(Paint.Cap.ROUND);
        bracketPaint.setStrokeJoin(Paint.Join.ROUND);
    }

    /** The square to aim at, in this view's coordinates (empty before layout). */
    public RectF getFrameRect() {
        return new RectF(frameRect);
    }

    @Override
    protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        super.onSizeChanged(width, height, oldWidth, oldHeight);
        float side = Math.min(width, height) * 0.68f;
        float cx = width / 2f;
        float cy = height / 2f;
        frameRect.set(cx - side / 2f, cy - side / 2f, cx + side / 2f, cy + side / 2f);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (frameRect.isEmpty()) return;

        // Dim everything but the square.
        dimPath.reset();
        dimPath.setFillType(Path.FillType.EVEN_ODD);
        dimPath.addRect(0, 0, getWidth(), getHeight(), Path.Direction.CW);
        dimPath.addRoundRect(frameRect, cornerRadius, cornerRadius, Path.Direction.CW);
        canvas.drawPath(dimPath, dimPaint);

        canvas.drawRoundRect(frameRect, cornerRadius, cornerRadius, outlinePaint);

        // Four corner brackets, drawn once and rotated around the centre.
        float cx = getWidth() / 2f;
        float cy = getHeight() / 2f;
        for (int corner = 0; corner < 4; corner += 1) {
            canvas.save();
            canvas.rotate(corner * 90f, cx, cy);
            drawBracket(canvas);
            canvas.restore();
        }
    }

    /** Top-left bracket. */
    private void drawBracket(Canvas canvas) {
        float inset = bracketStroke / 2f;
        float left = frameRect.left + inset;
        float top = frameRect.top + inset;
        float start = left + cornerRadius;
        float end = top + cornerRadius;
        bracketPath.reset();
        bracketPath.moveTo(left, end + bracketLength);
        bracketPath.lineTo(left, end);
        bracketPath.quadTo(left, top, start, top);
        bracketPath.lineTo(left + cornerRadius + bracketLength, top);
        canvas.drawPath(bracketPath, bracketPaint);
    }
}
