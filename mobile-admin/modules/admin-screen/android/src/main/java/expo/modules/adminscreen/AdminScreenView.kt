package expo.modules.adminscreen

import android.content.Context
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.view.Surface
import android.view.TextureView
import android.view.ViewGroup
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * TextureView that registers its surface with the shared [H264Decoder] and
 * letterboxes the decoded frame ("contain") via a transform matrix, so a
 * portrait phone stream isn't stretched inside wide inline/fullscreen boxes.
 */
class AdminScreenView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val textureView = TextureView(context)
  private var surface: Surface? = null
  private var frameWidth = 0
  private var frameHeight = 0

  private val frameSizeListener: (Int, Int) -> Unit = { w, h ->
    frameWidth = w
    frameHeight = h
    textureView.post { applyTransform() }
  }

  init {
    layoutParams = LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT
    )
    addView(
      textureView,
      LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    )
    AdminScreenModule.decoder.frameSizeListeners.add(frameSizeListener)
    textureView.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
      override fun onSurfaceTextureAvailable(st: SurfaceTexture, width: Int, height: Int) {
        val created = Surface(st)
        surface = created
        AdminScreenModule.decoder.attachSurface(created)
        applyTransform()
      }

      override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, width: Int, height: Int) {
        applyTransform()
      }

      override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
        surface?.let { AdminScreenModule.decoder.detachSurface(it) }
        surface = null
        return true
      }

      override fun onSurfaceTextureUpdated(st: SurfaceTexture) = Unit
    }
  }

  override fun onDetachedFromWindow() {
    AdminScreenModule.decoder.frameSizeListeners.remove(frameSizeListener)
    super.onDetachedFromWindow()
  }

  private fun applyTransform() {
    val vw = textureView.width.toFloat()
    val vh = textureView.height.toFloat()
    if (vw <= 0f || vh <= 0f || frameWidth <= 0 || frameHeight <= 0) {
      textureView.setTransform(Matrix())
      return
    }
    val scale = minOf(vw / frameWidth.toFloat(), vh / frameHeight.toFloat())
    val matrix = Matrix()
    matrix.setScale(scale, scale, vw / 2f, vh / 2f)
    textureView.setTransform(matrix)
  }
}
