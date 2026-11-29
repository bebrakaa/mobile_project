export default ({ config }) => {
  const googleServicesFile = process.env.ROAD_MONITOR_GOOGLE_SERVICES_FILE;
  return {
    ...config,
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) },
    plugins: config.plugins.map(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
      ? ['expo-build-properties', { android: { usesCleartextTraffic: process.env.ROAD_MONITOR_LOCAL_BUILD === '1' } }]
      : plugin),
  };
};
