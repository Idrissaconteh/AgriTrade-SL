// Choosing a photo and making it small BEFORE it is sent (design.md section 9: low data; RF-08). The server checks it again.
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

const MAX_SIDE = 1280;

export type PhotoSource = "library" | "camera";

/** Returns the address of a compressed JPEG, null if the person cancelled, or throws an Error with a plain message. */
export async function pickPhoto(source: PhotoSource): Promise<string | null> {
  if (source === "camera") {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error("The camera is turned off for this app. Turn it on in your phone settings, or choose a photo from your gallery.");
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.9, allowsEditing: false };
  const result = source === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets?.[0]) return null;
  const a = result.assets[0];
  const ctx = ImageManipulator.manipulate(a.uri);
  if (a.width > MAX_SIDE || a.height > MAX_SIDE) ctx.resize(a.width >= a.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  const image = await ctx.renderAsync();
  const out = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.7 });
  return out.uri;
}
