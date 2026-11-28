export default ({ config }) => ({
  ...config,
  plugins: config.plugins.map(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
    ? ['expo-build-properties', { android: { usesCleartextTraffic: process.env.ROAD_MONITOR_LOCAL_BUILD === '1' } }]
    : plugin),
});
