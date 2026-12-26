const MAX_PHOTO_BYTES = 5 * 1024 * 1024

/** Why this form entry cannot be used as a photo, or null. */
export function photoProblem(photo: FormDataEntryValue | null): string | null {
  if (!(photo instanceof File) || photo.size === 0) return 'Choose a photo'
  return photo.size > MAX_PHOTO_BYTES ? 'The photo is over 5 MB. Use a smaller one.' : null
}

export async function toBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const CHUNK = 0x8000
  const parts = Array.from({ length: Math.ceil(bytes.length / CHUNK) }, (_, i) =>
    String.fromCharCode(...bytes.subarray(i * CHUNK, (i + 1) * CHUNK)),
  )
  return btoa(parts.join(''))
}
