import { requireOptionalNativeModule } from 'expo-modules-core';

// null when running somewhere without the native code (e.g. Expo Go / web)
export default requireOptionalNativeModule('LocalarmEngine');
