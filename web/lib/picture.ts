const LONGEST = 1024;

/** A picture small enough to send to the language model, as a data URL. */
export async function shrink(file: File): Promise<string> {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error("That file is not a picture this browser can open.");
  });
  const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}
