import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'fs/promises';
import { v2 as cloudinary } from 'cloudinary';
import streamifier from 'streamifier';
import Product from './product.js';
import path from 'path'

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const uploadToCloudinary = (buffer, folder = 'yaduvanshi-electronics') =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: 'image', format: 'webp' },
      (err, result) => (err ? reject(err) : resolve(result))
    );
    streamifier.createReadStream(buffer).pipe(stream);
  });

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
    const price = req.body.price !== undefined ? String(req.body.price).trim() : '';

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
                .rotate()
        .resize({ width: 1000, withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();

      const uploaded = await uploadToCloudinary(compressedBuffer);
      imageSizeKB = Number((compressedBuffer.length / 1024).toFixed(1));
      imageUrl = uploaded.secure_url;
    }

    const uploaded = await uploadToCloudinary(compressedBuffer);
      imageSizeKB = Number((compressedBuffer.length / 1024).toFixed(1));
      imageUrl = uploaded.secure_url;
      var imagePublicId = uploaded.public_id || '';
    
    const status = ['live', 'in_stock', 'made_to_order', 'draft', 'out_of_stock'].includes(req.body.status)
      ? req.body.status
      : 'live';
    const featured = req.body.featured === 'true' || req.body.featured === true;



    const created = await Product.create({
      name: name.trim(),
      category: category?.trim() || 'Control Panels',
      brand: brand?.trim() || 'Yaduvanshi Electronics',
      description: description?.trim() || '',
      price,
      specs: parsedSpecs,
      imageUrl,
      imageSizeKB
    });

    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ message: err.message || 'Failed to create product' });
  }
});


    // Update existing product (fields + optional new image)
app.put('/api/products/:id', upload.single('image'), async (req, res) => {
  try {
    const existing = await Product.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ message: 'Product not found' });
    }

    const updateData = {};
    if (req.body.name !== undefined) updateData.name = String(req.body.name).trim();
    if (req.body.category !== undefined) updateData.category = String(req.body.category).trim();
    if (req.body.brand !== undefined) updateData.brand = String(req.body.brand).trim();
    if (req.body.price !== undefined) updateData.price = String(req.body.price).trim();
    if (req.body.description !== undefined) updateData.description = String(req.body.description).trim();

    if (req.body.specs !== undefined) {
      const rawSpecs = typeof req.body.specs === 'string' ? JSON.parse(req.body.specs) : req.body.specs;
      if (Array.isArray(rawSpecs)) {
        updateData.specs = rawSpecs
          .filter((s) => s && s.label && s.value)
          .map((s) => ({ label: String(s.label).trim(), value: String(s.value).trim() }));
      }
    }

    if (req.file) {
      const fileName = `${Date.now()}-${Math.round(Math.random() * 1e6)}.webp`;
      const outPath = path.join(uploadsDir, fileName);



            const compressedBuffer = await sharp(req.file.buffer)


                .rotate()
        .resize({ width: 1000, withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();

      const uploaded = await uploadToCloudinary(compressedBuffer);
      updateData.imageSizeKB = Number((compressedBuffer.length / 1024).toFixed(1));
      updateData.imageUrl = uploaded.secure_url;
    }



    const updated = await Product.findByIdAndUpdate(req.params.id, updateData, { new: true });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ message: err.message || 'Failed to update product' });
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
    if (deleted.imagePublicId) {
      await cloudinary.uploader.destroy(deleted.imagePublicId).catch(() => {});
    }

    res.json({ message: 'Product deleted', id: req.params.id });
  } catch (err) {
    res.status(400).json({ message: 'Invalid product ID' });
  }
});

    

app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);
});