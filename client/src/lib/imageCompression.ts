export const DPR_IMAGE_COMPRESSION_THRESHOLD_BYTES = 1024 * 1024; // 1 MiB
export const DPR_IMAGE_MAX_DIMENSION = 1920;
export const DPR_IMAGE_JPEG_QUALITY = 0.8;

export type ImageCompressionResult = {
  file: File;
  compressed: boolean;
  originalBytes: number;
  outputBytes: number;
  reason?: 'below_threshold' | 'not_image' | 'decode_fallback' | 'not_smaller';
};

export async function compressSitePhoto(
  file: File,
  options?: { maxDimension?: number; quality?: number },
): Promise<ImageCompressionResult> {
  const originalBytes = file.size;
  if (originalBytes < DPR_IMAGE_COMPRESSION_THRESHOLD_BYTES) {
    return {
      file,
      compressed: false,
      originalBytes,
      outputBytes: originalBytes,
      reason: 'below_threshold',
    };
  }

  if (file.type && !file.type.startsWith('image/')) {
    return {
      file,
      compressed: false,
      originalBytes,
      outputBytes: originalBytes,
      reason: 'not_image',
    };
  }

  if (typeof createImageBitmap !== 'function') {
    return {
      file,
      compressed: false,
      originalBytes,
      outputBytes: originalBytes,
      reason: 'decode_fallback',
    };
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const maxDim = options?.maxDimension ?? DPR_IMAGE_MAX_DIMENSION;
    const quality = options?.quality ?? DPR_IMAGE_JPEG_QUALITY;

    const longestSide = Math.max(bitmap.width, bitmap.height);
    const scale = longestSide > maxDim ? maxDim / longestSide : 1;
    const targetWidth = Math.max(1, Math.round(bitmap.width * scale));
    const targetHeight = Math.max(1, Math.round(bitmap.height * scale));

    let blob: Blob | null = null;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(targetWidth, targetHeight);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
      blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    } else if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
      blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality),
      );
    }

    if (!blob || blob.size >= originalBytes) {
      return {
        file,
        compressed: false,
        originalBytes,
        outputBytes: originalBytes,
        reason: blob ? 'not_smaller' : 'decode_fallback',
      };
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'site-photo';
    const compressedFile = new File([blob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    });
    return {
      file: compressedFile,
      compressed: true,
      originalBytes,
      outputBytes: compressedFile.size,
    };
  } catch {
    return {
      file,
      compressed: false,
      originalBytes,
      outputBytes: originalBytes,
      reason: 'decode_fallback',
    };
  } finally {
    bitmap?.close?.();
  }
}

export function createSequentialCompressionQueue() {
  let chain: Promise<void> = Promise.resolve();

  return function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = chain.then(task, task);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
}
