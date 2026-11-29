export default ({ config }) => {
  const googleServicesFile = process.env.ROAD_MONITOR_GOOGLE_SERVICES_FILE;
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  return {
    ...config,
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) },
    ...(projectId ? { extra: { ...config.extra, eas: { ...config.extra?.eas, projectId } } } : {}),
    plugins: config.plugins.map(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
      ? ['expo-build-properties', { android: { usesCleartextTraffic: process.env.ROAD_MONITOR_LOCAL_BUILD === '1' } }]
      : plugin),
  };
};
