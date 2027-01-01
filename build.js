// Inlines the fonts, icons, sound and QR libraries into src/app.html and writes index.html.
// Run after editing src/app.html:  node build.js
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');

const b64 = f => fs.readFileSync(path.join(__dirname, f)).toString('base64');
const fonts = [['Oswald', 'oswald', '200 700'], ['Inter', 'inter', '100 900']].map(([family, file, weight]) =>
  `@font-face { font-family: ${family}; font-weight: ${weight}; font-display: swap; ` +
  `src: url(data:font/woff2;base64,${b64(`vendor/fonts/${file}-latin-wght-normal.woff2`)}) format('woff2'); }`
).join('\n');

const icons = '<!-- Icons: Font Awesome Free 6.5.1, CC BY 4.0, https://fontawesome.com/license/free -->\n' +
  '<svg xmlns="http://www.w3.org/2000/svg" style="display:none">' +
  fs.readdirSync(path.join(__dirname, 'vendor/icons')).filter(f => f.endsWith('.svg')).sort().map(f =>
    read(`vendor/icons/${f}`)
      .replace(/<!--[\s\S]*?-->/, '')
      .replace(/<svg[^>]*viewBox="([^"]+)"[^>]*>/, `<symbol id="i-${f.slice(0, -4)}" viewBox="$1">`)
      .replace('</svg>', '</symbol>')
  ).join('') + '</svg>';

const html = read('src/app.html')
  .replace('@@SOUND@@', () => b64('sounds/received.mp3'))
  .replace('/*@@FONTS@@*/', () => fonts)
  .replace('<!--@@ICONS@@-->', () => icons)
  .replace('/*@@QRCODE@@*/', () => read('vendor/qrcode.js'))
  .replace('/*@@JSQR@@*/', () =>
    '/* jsQR 1.4.0, (c) Cosmo Wolfe, Apache License 2.0: https://www.apache.org/licenses/LICENSE-2.0 */\n' +
    read('vendor/jsQR.js'));

fs.writeFileSync(path.join(__dirname, 'index.html'), html);
console.log('index.html', Math.round(html.length / 1024) + ' KB');
