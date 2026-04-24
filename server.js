const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");

const app = express();
app.use(express.json());
app.use(cors());

mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log("MongoDB Connected ✅"))
  .catch(err => console.log("DB Error:", err));

// Dataset schema
const DatasetSchema = new mongoose.Schema({
  name: { type: String, default: () => "Dataset " + new Date().toLocaleString("en-BD", { timeZone: "Asia/Dhaka" }) },
  createdAt: { type: Date, default: Date.now }
});

// Reading schema
const ReadingSchema = new mongoose.Schema({
  datasetId: { type: mongoose.Schema.Types.ObjectId, ref: "Dataset", required: true },
  temp: Number,
  tds: Number,
  ph: Number,
  do: Number,
  time: { type: Date, default: Date.now }
});

const Dataset = mongoose.model("Dataset", DatasetSchema);
const Reading = mongoose.model("Reading", ReadingSchema);

// --- Dataset routes ---

// Get all datasets
app.get("/datasets", async (req, res) => {
  const datasets = await Dataset.find().sort({ createdAt: -1 });
  // count readings per dataset
  const result = await Promise.all(datasets.map(async (ds) => {
    const count = await Reading.countDocuments({ datasetId: ds._id });
    return { ...ds.toObject(), count };
  }));
  res.json(result);
});

// Create new dataset
app.post("/datasets", async (req, res) => {
  const ds = new Dataset({ name: req.body.name });
  await ds.save();
  res.json(ds);
});

// Delete a dataset and all its readings
app.delete("/datasets/:id", async (req, res) => {
  await Reading.deleteMany({ datasetId: req.params.id });
  await Dataset.findByIdAndDelete(req.params.id);
  res.json({ message: "Dataset deleted ✅" });
});

// Rename a dataset
app.patch("/datasets/:id", async (req, res) => {
  const ds = await Dataset.findByIdAndUpdate(req.params.id, { name: req.body.name }, { new: true });
  res.json(ds);
});

// --- Reading routes ---

// Get readings for a dataset
app.get("/datasets/:id/data", async (req, res) => {
  const limit = parseInt(req.query.limit) || 0; // 0 = no limit
  let query = Reading.find({ datasetId: req.params.id }).sort({ time: -1 });
  if (limit > 0) query = query.limit(limit);
  const data = await query;
  res.json(data);
});

// POST data — requires datasetId in body
app.post("/data", async (req, res) => {
  if (!req.body.datasetId) return res.status(400).send("datasetId required");
  const r = new Reading(req.body);
  await r.save();
  res.send("Saved ✅");
});

// Legacy GET /data (latest 100 from newest dataset)
app.get("/data", async (req, res) => {
  const latest = await Dataset.findOne().sort({ createdAt: -1 });
  if (!latest) return res.json([]);
  const data = await Reading.find({ datasetId: latest._id }).sort({ time: -1 }).limit(100);
  res.json(data);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Server running on port", PORT));