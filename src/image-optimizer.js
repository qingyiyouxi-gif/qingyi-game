// Client-side image optimizer for uploads. Animated GIFs and small images are
// passed through unchanged; raster photos/large artwork are resized and encoded
// as WebP only when the browser encoder produces a meaningfully smaller file.
export async function optimizeImageFile(file, options = {}) {
  if (!file || !/^image\/(?:jpeg|png|webp)$/i.test(file.type || "")) return file;
  const maxWidth = Math.max(320, Number(options.maxWidth) || 1920);
  const maxHeight = Math.max(320, Number(options.maxHeight) || 1920);
  const quality = Math.max(0.55, Math.min(0.92, Number(options.quality) || 0.84));
  const minBytes = Math.max(0, Number(options.minBytes) || 160 * 1024);
  if (file.size < minBytes || typeof createImageBitmap !== "function" || typeof File !== "function") return file;

  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    if (!bitmap.width || !bitmap.height) return file;
    const scale = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", quality));
    if (!blob || blob.type !== "image/webp" || blob.size >= file.size * 0.92) return file;
    const baseName = String(file.name || "image").replace(/\.[^.]+$/, "") || "image";
    return new File([blob], `${baseName}.webp`, { type: "image/webp", lastModified: file.lastModified || Date.now() });
  } catch {
    // Compression is an enhancement, never a blocker for the original upload.
    return file;
  } finally {
    bitmap?.close?.();
  }
}
