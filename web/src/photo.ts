import type { Space } from "@manja/core";
import { getUploadForm } from "./api.ts";

const LONG_SIDE_PX = 1600;
const JPEG_QUALITY = 0.8;

/**
 * Redraw the photo on a canvas, long side at most 1600 px, as JPEG at 0.8.
 * Redrawing keeps only pixels, so EXIF data (GPS, phone model) is dropped.
 */
export async function shrinkPhoto(file: File): Promise<Blob> {
  // imageOrientation "from-image" keeps phone photos upright before the EXIF tag is lost.
  const img = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, LONG_SIDE_PX / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not read this photo"))), "image/jpeg", JPEG_QUALITY),
  );
}

/** Upload straight to S3 with the signed form. Returns the photo key. A crew token makes it an "after" photo. */
export async function uploadPhoto(
  space: Space,
  photo: Blob,
  onProgress: (percent: number) => void,
  crewToken?: string,
): Promise<string> {
  const { url, fields, photoKey } = await getUploadForm(space, crewToken);
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append("file", photo);
  // XHR, not fetch, because fetch has no upload progress.
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((100 * e.loaded) / e.total));
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error("Upload failed")));
    xhr.onerror = () => reject(new Error("Upload failed"));
    xhr.send(form);
  });
  return photoKey;
}
