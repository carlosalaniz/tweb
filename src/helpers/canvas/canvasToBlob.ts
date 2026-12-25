export function canvasToOptionalBlob(canvas: HTMLCanvasElement, type?: string, quality?: number) {
  return new Promise<Blob | undefined>((resolve) => {
    canvas.toBlob((blob) => resolve(blob ?? undefined), type, quality);
  });
}

export default function canvasToBlob(canvas: HTMLCanvasElement, type?: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if(blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to encode canvas'));
      }
    }, type, quality);
  });
}
