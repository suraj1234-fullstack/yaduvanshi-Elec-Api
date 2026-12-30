import mongoose from 'mongoose';

const specItemSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    value: { type: String, required: true, trim: true }
  },
  { _id: false }
);

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    category: { type: String, default: 'Control Panels', trim: true },
    brand: { type: String, default: 'Yaduvanshi Electronics', trim: true },
    description: { type: String, default: '', trim: true },
    price: { type: String, default: '', trim: true },
    specs: { type: [specItemSchema], default: [] },
    imageUrl: { type: String, default: '' }, // Compressed WebP file URL
    images: { type: [String], default: [] }, // Up to 3 compressed WebP URLs
    imageSizeKB: { type: Number, default: 0 },
    imagePublicId: { type: String, default: '' },
    imagePublicIds: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['live', 'in_stock', 'made_to_order', 'draft', 'out_of_stock'],
      default: 'live'
    },
    featured: { type: Boolean, default: false },
    inquiryClicks: {
      call: { type: Number, default: 0 },
      email: { type: Number, default: 0 },
      whatsapp: { type: Number, default: 0 },
      quote: { type: Number, default: 0 }
    }
  },
  { timestamps: true }
);

export default mongoose.model('Product', productSchema);