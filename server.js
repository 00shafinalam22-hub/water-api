const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");

const app = express();
app.use(express.json());
app.use(cors());

mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log("MongoDB Connected ✅"))
  .catch(err => console.log("DB Error:", err));

const Data = mongoose.model("Data", {
  temp: Number,
  tds: Number,
  ph: Number,
  time: { type: Date, default: Date.now }
});

app.post("/data", async (req, res) => {
  const d = new Data(req.body);
  await d.save();
  res.send("Saved ✅");
});

app.get("/data", async (req, res) => {
  const limit = parseInt(req.query.limit) || 500;
  const data = await Data.find().sort({ time: -1 }).limit(limit);
  res.json(data);
});
// Delete all data
app.delete("/data", async (req, res) => {
  await Data.deleteMany({});
  res.send("All data deleted ✅");
});
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Server running on port", PORT));