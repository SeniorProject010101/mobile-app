import { memo, useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

// Picamera2's index.html embeds stream.mjpg. Keep the image and omit the demo heading.
const html = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { margin:0; background:#111827; color:white; font:14px sans-serif }
  img, div { position:absolute; inset:0; width:100%; height:100%; object-fit:contain }
  div { display:grid; place-items:center }
</style>
<div>Connecting to camera…</div>
<img alt="">
<script>
  const image = document.querySelector('img');
  const message = document.querySelector('div');
  image.onload = () => { message.style.display = 'none'; };
  image.onerror = () => {
    message.style.display = 'grid';
    message.textContent = 'Camera unavailable. Retrying…';
    setTimeout(() => { image.src = 'stream.mjpg'; }, 2000);
  };
  image.src = 'stream.mjpg';
</script>`;

export const PiCamera = memo(function PiCamera({ page }: { page: string }) {
  const [active, setActive] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  if (!active) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <WebView
        key={page}
        testID="pi-camera"
        accessibilityLabel="Live camera view"
        originWhitelist={['*']}
        source={{ html, baseUrl: page }}
        scrollEnabled={false}
        style={{ backgroundColor: '#111827' }}
      />
    </View>
  );
});
