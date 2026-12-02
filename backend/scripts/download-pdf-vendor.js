const https = require('https');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '../../frontend/public/vendor');
fs.mkdirSync(dir, { recursive: true });

const files = [
  ['https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js', 'html2canvas.min.js'],
  ['https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js', 'jspdf.umd.min.js'],
];

function get(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(get(res.headers.location, dest));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`${url} returned ${res.statusCode}`));
      }
      const file = fs.createWriteStream(dest);
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve(dest)));
      file.on('error', reject);
    }).on('error', reject);
  });
}

(async () => {
  for (const [url, name] of files) {
    const dest = path.join(dir, name);
    await get(url, dest);
    const size = fs.statSync(dest).size;
    console.log(name, size);
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
