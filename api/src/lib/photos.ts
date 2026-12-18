import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const s3 = new S3Client({});
const bucket = () => process.env.PHOTO_BUCKET ?? "";

/** docs/API.md "POST /uploads": image/jpeg from 1 to 5,000,000 bytes. */
export const MAX_PHOTO_BYTES = 5_000_000;
const FORM_S = 5 * 60;
const LINK_S = 15 * 60;

/** Signed form for one photo. S3 itself refuses another type, a bigger file or another key. */
export const uploadForm = (key: string) =>
  createPresignedPost(s3, {
    Bucket: bucket(),
    Key: key,
    Fields: { "Content-Type": "image/jpeg" },
    Conditions: [
      ["content-length-range", 1, MAX_PHOTO_BYTES],
      ["eq", "$Content-Type", "image/jpeg"],
    ],
    Expires: FORM_S,
  });

/** True if the photo exists, is image/jpeg and is within the size limit. */
export async function photoOk(key: string): Promise<boolean> {
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    const size = head.ContentLength ?? 0;
    return head.ContentType === "image/jpeg" && size >= 1 && size <= MAX_PHOTO_BYTES;
  } catch (e) {
    if ((e as Error).name === "NotFound") return false;
    throw e;
  }
}

/** Signed read link that lasts 15 minutes. The bucket stays private. */
export const photoUrl = (key: string) =>
  getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: LINK_S });
