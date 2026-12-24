import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'fs/promises';
import path from 'path';
import Product from './product.js';

const app = express();
const PORT = process.env.PORT || 5000;
const uploadsDir = path.resolve('uploads');

await fs.mkdir(uploadsDir, { recursive: true });

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use('/uploads', express.static(uploadsDir));

// Memory upload (max 5MB raw input before compression)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }
});

// MongoDB Connection
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log('MongoDB connected'))
  .catch((err) => {
    console.error('MongoDB error:', err.message);
    process.exit(1);
  });

// Health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

// Get all products
app.get('/api/products', async (req, res) => {
  try {
    const products = await Product.find().sort({ createdAt: -1 });
    res.json(products);
  } catch (err) {
    res.status(500).json({ message: 'Failed to fetch products' });
  }
});

// Create product with compressed WebP file + imageUrl + dynamic specs
app.post('/api/products', upload.single('image'), async (req, res) => {
  try {
    const { name, category, brand, description } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ message: 'Product name is required' });
    }

    // specs frontend se JSON string mein aayega: '[{"label":"Voltage","value":"415V"}]'
    let parsedSpecs = [];
    if (req.body.specs) {
      const rawSpecs =
        typeof req.body.specs === 'string' ? JSON.parse(req.body.specs) : req.body.specs;
      if (Array.isArray(rawSpecs)) {
        parsedSpecs = rawSpecs
          .filter((s) => s && s.label && s.value)
          .map((s) => ({
            label: String(s.label).trim(),
            value: String(s.value).trim()
          }));
      }
    }

    let imageUrl = '';
    let imageSizeKB = 0;

    if (req.file) {
      const fileName = `${Date.now()}-${Math.round(Math.random() * 1e6)}.webp`;
      const outPath = path.join(uploadsDir, fileName);

      const compressedBuffer = await sharp(req.file.buffer)
        .resize({ width: 1000, withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();

      await fs.writeFile(outPath, compressedBuffer);
      imageSizeKB = Number((compressedBuffer.length / 1024).toFixed(1));
      imageUrl = `${req.protocol}://${req.get('host')}/uploads/${fileName}`;
    }

    const created = await Product.create({
      name: name.trim(),
      category: category?.trim() || 'Control Panels',
      brand: brand?.trim() || 'Yaduvanshi Electronics',
      description: description?.trim() || '',
      specs: parsedSpecs,
      imageUrl,
      imageSizeKB
    });

    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ message: err.message || 'Failed to create product' });
  }
});

// Delete product + remove its uploaded WebP file if present
app.delete('/api/products/:id', async (req, res) => {
  try {
    const deleted = await Product.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ message: 'Product not found' });
    }

    if (deleted.imageUrl && deleted.imageUrl.includes('/uploads/')) {
      const fileName = path.basename(deleted.imageUrl);
      await fs.unlink(path.join(uploadsDir, fileName)).catch(() => {});
    }

    res.json({ message: 'Product deleted', id: req.params.id });
  } catch (err) {
    res.status(400).json({ message: 'Invalid product ID' });
  }
});

app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);
});