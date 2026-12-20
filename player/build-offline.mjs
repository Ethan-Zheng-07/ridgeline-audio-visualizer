import { readFileSync as read, writeFileSync } from 'node:fs';

const html = read('dist/index.html', 'utf8')
  .replace(/<script[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, src) => {
    const js = read('dist' + src, 'utf8').replace(/<\/script/gi, '<\\/script');
    return '<script type="module">\n' + js + '\n</script>';
  })
  .replace(/<link[^>]*href="([^"]+\.css)"[^>]*>/g, (_, href) => {
    return '<style>' + read('dist' + href, 'utf8') + '</style>';
  });

if (!html.includes('<script type="module">')) {
  throw new Error('Offline bundle script inline failed');
}

writeFileSync('ridgeline-audio-visualizer.html', html);
console.log(
  `Built ridgeline-audio-visualizer.html (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KB)`
);
