import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

export async function selectPhoto(camera: boolean) {
  if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    throw new Error('Разрешите камеру в настройках или выберите фото из галереи.');
  }
  const capture = camera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync;
  const result = await capture({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled) return;
  const asset = result.assets[0];
  const context = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > 1600) {
    context.resize(asset.width >= asset.height ? { width: 1600 } : { height: 1600 });
  }
  const image = await context.renderAsync();
  const encoded = await image.saveAsync({ format: SaveFormat.JPEG, compress: .78, base64: true });
  if (!encoded.base64 || encoded.base64.length > 5_590_000) throw new Error('Выберите фото меньшего размера.');
  return { uri: encoded.uri, base64: encoded.base64 };
}
