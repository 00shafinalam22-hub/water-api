const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");

const app = express();
app.use(express.json());
app.use(cors());

mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log("MongoDB Connected ✅"))
  .catch(err => console.log("DB Error:", err));

// ── SCHEMAS ──
const DatasetSchema = new mongoose.Schema({
  name: { type: String, default: () => "Session " + new Date().toLocaleString("en-BD", { timeZone: "Asia/Dhaka" }) },
  createdAt: { type: Date, default: Date.now }
});

const ReadingSchema = new mongoose.Schema({
  datasetId: { type: mongoose.Schema.Types.ObjectId, ref: "Dataset", required: true },
  temp: Number,
  tds: Number,
  ph: Number,
  do: Number,
  time: { type: Date, default: Date.now }
});

// Active session — যেটাতে ESP32 data পাঠাবে
const ActiveSchema = new mongoose.Schema({
  datasetId: { type: mongoose.Schema.Types.ObjectId, ref: "Dataset" }
});

const Dataset = mongoose.model("Dataset", DatasetSchema);
const Reading = mongoose.model("Reading", ReadingSchema);
const Active  = mongoose.model("Active", ActiveSchema);

// ── HELPER: get or set active dataset id ──
async function getActiveDsId() {
  const rec = await Active.findOne();
  return rec ? rec.datasetId : null;
}

async function setActiveDsId(id) {
  let rec = await Active.findOne();
  if (rec) { rec.datasetId = id; await rec.save(); }
  else { await new Active({ datasetId: id }).save(); }
}

// ── DATASETS ──

// Get all datasets with reading count + active flag
app.get("/datasets", async (req, res) => {
  const datasets = await Dataset.find().sort({ createdAt: -1 });
  const activeDsId = await getActiveDsId();
  const result = await Promise.all(datasets.map(async (ds) => {
    const count = await Reading.countDocuments({ datasetId: ds._id });
    return { ...ds.toObject(), count, isActive: String(ds._id) === String(activeDsId) };
  }));
  res.json(result);
});

// Create new dataset — auto set as active
app.post("/datasets", async (req, res) => {
  const ds = new Dataset({ name: req.body.name });
  await ds.save();
  await setActiveDsId(ds._id); // ← নতুন session auto active
  res.json(ds);
});

// Delete dataset and its readings
app.delete("/datasets/:id", async (req, res) => {
  await Reading.deleteMany({ datasetId: req.params.id });
  await Dataset.findByIdAndDelete(req.params.id);

  // যদি active dataset delete হয় → latest dataset কে active করো
  const activeDsId = await getActiveDsId();
  if (String(activeDsId) === req.params.id) {
    const latest = await Dataset.findOne().sort({ createdAt: -1 });
    if (latest) await setActiveDsId(latest._id);
    else await Active.deleteMany({}); // কোনো dataset নেই
  }

  res.json({ message: "Dataset deleted ✅" });
});

// Rename dataset
app.patch("/datasets/:id", async (req, res) => {
  const ds = await Dataset.findByIdAndUpdate(req.params.id, { name: req.body.name }, { new: true });
  res.json(ds);
});

// ✅ SET ACTIVE — website থেকে ESP32 এর target session বদলানো
app.post("/datasets/:id/activate", async (req, res) => {
  const ds = await Dataset.findById(req.params.id);
  if (!ds) return res.status(404).json({ error: "Dataset not found" });
  await setActiveDsId(ds._id);
  res.json({ message: "Active dataset set ✅", datasetId: ds._id, name: ds.name });
});

// Get active dataset info
app.get("/datasets/active", async (req, res) => {
  const activeDsId = await getActiveDsId();
  if (!activeDsId) return res.json(null);
  const ds = await Dataset.findById(activeDsId);
  res.json(ds || null);
});

// Get readings for a dataset
app.get("/datasets/:id/data", async (req, res) => {
  const limit = parseInt(req.query.limit) || 0;
  let query = Reading.find({ datasetId: req.params.id }).sort({ time: -1 });
  if (limit > 0) query = query.limit(limit);
  const data = await query;
  res.json(data);
});

// ── POST READING ──
// ESP32 datasetId পাঠালে সেটাতে save করে
// datasetId না পাঠালে active dataset এ save করে
app.post("/data", async (req, res) => {
  let dsId = req.body.datasetId;

  if (!dsId) {
    // active dataset এ save
    dsId = await getActiveDsId();
    if (!dsId) {
      // কোনো dataset নেই → auto create
      const ds = new Dataset({ name: "Auto Session " + new Date().toLocaleString("en-BD", { timeZone: "Asia/Dhaka" }) });
      await ds.save();
      await setActiveDsId(ds._id);
      dsId = ds._id;
    }
  } else {
    // ESP32 পাঠানো datasetId valid কিনা check
    const exists = await Dataset.findById(dsId);
    if (!exists) {
      // Dataset delete হয়ে গেছে → active dataset এ save
      dsId = await getActiveDsId();
      if (!dsId) return res.status(400).send("No active dataset");
    }
  }

  const r = new Reading({ ...req.body, datasetId: dsId });
  await r.save();
  res.send("Saved ✅");
});

// Legacy GET /data
app.get("/data", async (req, res) => {
  const activeDsId = await getActiveDsId();
  if (!activeDsId) return res.json([]);
  const data = await Reading.find({ datasetId: activeDsId }).sort({ time: -1 }).limit(100);
  res.json(data);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Server running on port", PORT));