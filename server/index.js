import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4000);

const { app, bootstrapInfo } = createApp();

app.listen(PORT, () => {
  console.log(`Fresh Veg Mart running at http://localhost:${PORT}`);
  console.log(`Private Owner Admin Login: http://localhost:${PORT}/admin/login`);
  if (bootstrapInfo) {
    console.log(`Initial owner credentials saved to ${path.resolve(__dirname, '.owner-bootstrap.txt')}`);
  }
});
