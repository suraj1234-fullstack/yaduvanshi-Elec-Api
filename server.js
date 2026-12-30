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
import path from 'path';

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

const productUploadMiddleware = upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'images', maxCount: 3 }
]);

const compressAndUploadFiles = async (files = []) => {
  const results = [];
  for (const file of files) {
    const compressedBuffer = await sharp(file.buffer)
      .rotate()
      .resize({ width: 1000, withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();

    const uploaded = await uploadToCloudinary(compressedBuffer);
    results.push({
      url: uploaded.secure_url,
      publicId: uploaded.public_id || '',
      sizeKB: Number((compressedBuffer.length / 1024).toFixed(1))
    });
  }
  return results;
};

// MongoDB Connection
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log('MongoDB connected'))
  .catch((err) => {
    console.error('MongoDB error:', err.message);
    process.exit(1);
  });

// Inquiries Schema (global across all users/regions)
const inquirySchema = new mongoose.Schema(
  {
    name: { type: String, default: 'Website Visitor', trim: true },
    company: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true },
    productId: { type: String, default: '', trim: true },
    productName: { type: String, default: 'General Inquiry', trim: true },
    type: { type: String, enum: ['email', 'quote', 'call'], default: 'quote' },
    clickedAt: { type: Date, default: Date.now },
    status: { type: String, enum: ['new', 'contacted', 'quoted', 'won', 'closed'], default: 'new' },
    message: { type: String, default: '', trim: true }
  },
  { timestamps: true }
);
const Inquiry = mongoose.models.Inquiry || mongoose.model('Inquiry', inquirySchema);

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

// Create product with up to 3 compressed WebP images + dynamic specs
app.post('/api/products', productUploadMiddleware, async (req, res) => {
  try {
    const { name, category, brand, description } = req.body;
    const price = req.body.price !== undefined ? String(req.body.price).trim() : '';

    if (!name || !name.trim()) {
      return res.status(400).json({ message: 'Product name is required' });
    }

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

    const rawFiles = [
      ...(req.files?.images || []),
      ...(req.files?.image || [])
    ];
    const dedupedFiles = Array.from(
      new Map(rawFiles.map((f) => [`${f.originalname}-${f.size}`, f])).values()
    ).slice(0, 3);

    const uploadedAssets = await compressAndUploadFiles(dedupedFiles);
    const images = uploadedAssets.map((a) => a.url);
    const imagePublicIds = uploadedAssets.map((a) => a.publicId).filter(Boolean);

    const imageUrl = images[0] || '';
    const imageSizeKB = uploadedAssets[0]?.sizeKB || 0;
    const imagePublicId = imagePublicIds[0] || '';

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
      images,
      imageSizeKB,
      imagePublicId,
      imagePublicIds,
      status,
      featured
    });

    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ message: err.message || 'Failed to create product' });
  }
});

// Track inquiry clicks on product (call / email / whatsapp / quote)
app.post('/api/products/:id/track', async (req, res) => {
  try {
    const type = ['call', 'email', 'whatsapp', 'quote'].includes(req.body?.type)
      ? req.body.type
      : 'email';

    const updated = await Product.findByIdAndUpdate(
      req.params.id,
      { $inc: { [`inquiryClicks.${type}`]: 1 } },
      { new: true }
    );
    if (!updated) {
      return res.status(404).json({ message: 'Product not found' });
    }
    res.json({ ok: true, inquiryClicks: updated.inquiryClicks });
  } catch (err) {
    res.status(400).json({ message: 'Failed to track inquiry click' });
  }
});

// Update existing product (fields + optional up to 3 new images)
app.put('/api/products/:id', productUploadMiddleware, async (req, res) => {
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
    if (['live', 'in_stock', 'made_to_order', 'draft', 'out_of_stock'].includes(req.body.status)) {
      updateData.status = req.body.status;
    }
    if (req.body.featured !== undefined) {
      updateData.featured = req.body.featured === 'true' || req.body.featured === true;
    }

    if (req.body.specs !== undefined) {
      const rawSpecs = typeof req.body.specs === 'string' ? JSON.parse(req.body.specs) : req.body.specs;
      if (Array.isArray(rawSpecs)) {
        updateData.specs = rawSpecs
          .filter((s) => s && s.label && s.value)
          .map((s) => ({ label: String(s.label).trim(), value: String(s.value).trim() }));
      }
    }

    let keptExistingUrls = Array.isArray(existing.images) ? [...existing.images] : [];
    if (req.body.existingImages !== undefined) {
      const parsedKept =
        typeof req.body.existingImages === 'string'
          ? JSON.parse(req.body.existingImages)
          : req.body.existingImages;
      if (Array.isArray(parsedKept)) {
        keptExistingUrls = parsedKept.filter(Boolean).slice(0, 3);
      }
    }

    const rawFiles = [
      ...(req.files?.images || []),
      ...(req.files?.image || [])
    ];
    const dedupedFiles = Array.from(
      new Map(rawFiles.map((f) => [`${f.originalname}-${f.size}`, f])).values()
    ).slice(0, 3);

    if (dedupedFiles.length > 0) {
      const uploadedAssets = await compressAndUploadFiles(dedupedFiles);
      const newUrls = uploadedAssets.map((a) => a.url);
      const newPublicIds = uploadedAssets.map((a) => a.publicId).filter(Boolean);

      const mergedImages = Array.from(new Set([...newUrls, ...keptExistingUrls])).slice(0, 3);
      updateData.images = mergedImages;
      updateData.imageUrl = mergedImages[0] || '';
      updateData.imageSizeKB = uploadedAssets[0]?.sizeKB || existing.imageSizeKB || 0;
      updateData.imagePublicId = newPublicIds[0] || existing.imagePublicId || '';
      updateData.imagePublicIds = Array.from(
        new Set([...newPublicIds, ...(existing.imagePublicIds || [])])
      ).slice(0, 3);
    } else if (req.body.existingImages !== undefined) {
      updateData.images = keptExistingUrls;
      updateData.imageUrl = keptExistingUrls[0] || '';
    }

    const updated = await Product.findByIdAndUpdate(req.params.id, updateData, { new: true });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ message: err.message || 'Failed to update product' });
  }
});

// Delete product + remove its uploaded WebP file / Cloudinary asset(s) if present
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

    const publicIds = Array.from(
      new Set([deleted.imagePublicId, ...(deleted.imagePublicIds || [])].filter(Boolean))
    );
    for (const pid of publicIds) {
      await cloudinary.uploader.destroy(pid).catch(() => {});
    }

    res.json({ message: 'Product deleted', id: req.params.id });
  } catch (err) {
    res.status(400).json({ message: 'Invalid product ID' });
  }
});

// Inquiries routes (for Admin panel Inquiries tab)
app.get('/api/inquiries', async (req, res) => {
  try {
    const list = await Inquiry.find().sort({ createdAt: -1 }).limit(500);
    res.json(list);
  } catch {
    res.status(500).json({ message: 'Failed to load inquiries' });
  }
});

app.post('/api/inquiries', async (req, res) => {
  try {
    const body = req.body || {};
    const created = await Inquiry.create({
      name: body.name || 'Website Visitor',
      company: body.company || '',
      phone: body.phone || '',
      email: body.email || '',
      productId: body.productId || '',
      productName: body.productName || 'General Inquiry',
      type: ['email', 'quote', 'call'].includes(body.type) ? body.type : 'quote',
      clickedAt: body.clickedAt ? new Date(body.clickedAt) : new Date(),
      status: body.status || 'new',
      message: body.message || ''
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ message: err.message || 'Failed to save inquiry' });
  }
});

app.patch('/api/inquiries/:id', async (req, res) => {
  try {
    const updated = await Inquiry.findByIdAndUpdate(
      req.params.id,
      { status: req.body?.status || 'new' },
      { new: true }
    );
    if (!updated) return res.status(404).json({ message: 'Inquiry not found' });
    res.json(updated);
  } catch {
    res.status(400).json({ message: 'Failed to update inquiry' });
  }
});

app.delete('/api/inquiries/:id', async (req, res) => {
  try {
    const deleted = await Inquiry.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ message: 'Inquiry not found' });
    res.json({ message: 'Inquiry deleted', id: req.params.id });
  } catch {
    res.status(400).json({ message: 'Invalid inquiry ID' });
  }
});

app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);
});