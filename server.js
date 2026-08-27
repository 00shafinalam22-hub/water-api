const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");

const app = express();

app.use(express.json());
app.use(cors());

// ================= MONGODB CONNECTION =================

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("MongoDB Connected ✅"))
  .catch((err) => console.log("DB Error:", err));

// ================= SCHEMAS =================

const DatasetSchema = new mongoose.Schema({
  name: {
    type: String,
    default: () =>
      "Session " +
      new Date().toLocaleString("en-BD", {
        timeZone: "Asia/Dhaka"
      })
  },

  createdAt: {
    type: Date,
    default: Date.now
  }
});

const ReadingSchema = new mongoose.Schema({
  datasetId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Dataset",
    required: true
  },

  // Water sensor data
  temp: Number,
  tds: Number,
  ph: Number,
  do: Number,

  // GPS location
  latitude: Number,
  longitude: Number,

  time: {
    type: Date,
    default: Date.now
  }
});

// ESP32 বর্তমানে কোন dataset-এ data পাঠাবে
const ActiveSchema = new mongoose.Schema({
  datasetId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Dataset"
  }
});

// ================= MODELS =================

const Dataset = mongoose.model("Dataset", DatasetSchema);
const Reading = mongoose.model("Reading", ReadingSchema);
const Active = mongoose.model("Active", ActiveSchema);

// ================= ACTIVE DATASET HELPERS =================

async function getActiveDsId() {
  const record = await Active.findOne();

  return record ? record.datasetId : null;
}

async function setActiveDsId(id) {
  let record = await Active.findOne();

  if (record) {
    record.datasetId = id;
    await record.save();
  } else {
    record = new Active({
      datasetId: id
    });

    await record.save();
  }
}

// ================= SERVER TEST =================

app.get("/", (req, res) => {
  res.json({
    message: "Water Quality API is running ✅"
  });
});

// ================= GET ALL DATASETS =================

app.get("/datasets", async (req, res) => {
  try {
    const datasets = await Dataset.find().sort({
      createdAt: -1
    });

    const activeDsId = await getActiveDsId();

    const result = await Promise.all(
      datasets.map(async (dataset) => {
        const count = await Reading.countDocuments({
          datasetId: dataset._id
        });

        return {
          ...dataset.toObject(),
          count: count,
          isActive:
            String(dataset._id) === String(activeDsId)
        };
      })
    );

    res.json(result);
  } catch (error) {
    console.error("Get datasets error:", error);

    res.status(500).json({
      error: "Could not load datasets"
    });
  }
});

// ================= CREATE DATASET =================

app.post("/datasets", async (req, res) => {
  try {
    const dataset = new Dataset({
      name: req.body.name
    });

    await dataset.save();

    // নতুন dataset automatically active হবে
    await setActiveDsId(dataset._id);

    res.status(201).json(dataset);
  } catch (error) {
    console.error("Create dataset error:", error);

    res.status(500).json({
      error: "Could not create dataset"
    });
  }
});

// ================= GET ACTIVE DATASET =================

app.get("/datasets/active", async (req, res) => {
  try {
    const activeDsId = await getActiveDsId();

    if (!activeDsId) {
      return res.json(null);
    }

    const dataset = await Dataset.findById(activeDsId);

    res.json(dataset || null);
  } catch (error) {
    console.error("Get active dataset error:", error);

    res.status(500).json({
      error: "Could not load active dataset"
    });
  }
});

// ================= ACTIVATE DATASET =================

app.post("/datasets/:id/activate", async (req, res) => {
  try {
    const dataset = await Dataset.findById(req.params.id);

    if (!dataset) {
      return res.status(404).json({
        error: "Dataset not found"
      });
    }

    await setActiveDsId(dataset._id);

    res.json({
      message: "Active dataset set ✅",
      datasetId: dataset._id,
      name: dataset.name
    });
  } catch (error) {
    console.error("Activate dataset error:", error);

    res.status(500).json({
      error: "Could not activate dataset"
    });
  }
});

// ================= GET DATASET READINGS =================

app.get("/datasets/:id/data", async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 0;

    let query = Reading.find({
      datasetId: req.params.id
    }).sort({
      time: -1
    });

    if (limit > 0) {
      query = query.limit(limit);
    }

    const data = await query;

    res.json(data);
  } catch (error) {
    console.error("Get readings error:", error);

    res.status(500).json({
      error: "Could not load readings"
    });
  }
});

// ================= RENAME DATASET =================

app.patch("/datasets/:id", async (req, res) => {
  try {
    const dataset = await Dataset.findByIdAndUpdate(
      req.params.id,
      {
        name: req.body.name
      },
      {
        new: true
      }
    );

    if (!dataset) {
      return res.status(404).json({
        error: "Dataset not found"
      });
    }

    res.json(dataset);
  } catch (error) {
    console.error("Rename dataset error:", error);

    res.status(500).json({
      error: "Could not rename dataset"
    });
  }
});

// ================= DELETE DATASET =================

app.delete("/datasets/:id", async (req, res) => {
  try {
    const activeDsId = await getActiveDsId();

    await Reading.deleteMany({
      datasetId: req.params.id
    });

    const deletedDataset =
      await Dataset.findByIdAndDelete(req.params.id);

    if (!deletedDataset) {
      return res.status(404).json({
        error: "Dataset not found"
      });
    }

    // Active dataset delete হলে latest dataset active হবে
    if (String(activeDsId) === req.params.id) {
      const latestDataset = await Dataset.findOne().sort({
        createdAt: -1
      });

      if (latestDataset) {
        await setActiveDsId(latestDataset._id);
      } else {
        await Active.deleteMany({});
      }
    }

    res.json({
      message: "Dataset deleted ✅"
    });
  } catch (error) {
    console.error("Delete dataset error:", error);

    res.status(500).json({
      error: "Could not delete dataset"
    });
  }
});

// ================= RECEIVE ESP32 DATA =================
// ESP32 POST করবে: /data

app.post("/data", async (req, res) => {
  try {
    let datasetId = await getActiveDsId();

    // Active dataset না থাকলে automatically তৈরি করবে
    if (!datasetId) {
      const dataset = new Dataset({
        name:
          "Auto Session " +
          new Date().toLocaleString("en-BD", {
            timeZone: "Asia/Dhaka"
          })
      });

      await dataset.save();
      await setActiveDsId(dataset._id);

      datasetId = dataset._id;
    }

    const reading = new Reading({
      datasetId: datasetId,

      temp: req.body.temp,
      tds: req.body.tds,
      ph: req.body.ph,
      do: req.body.do,

      latitude: req.body.latitude,
      longitude: req.body.longitude
    });

    await reading.save();

    res.status(201).json({
      message: "Saved ✅",
      reading: reading
    });
  } catch (error) {
    console.error("Save reading error:", error);

    res.status(500).json({
      error: "Could not save reading"
    });
  }
});

// ================= GET LATEST DATA =================
// Active dataset-এর সর্বশেষ 100 readings দেখাবে

app.get("/data", async (req, res) => {
  try {
    const activeDsId = await getActiveDsId();

    if (!activeDsId) {
      return res.json([]);
    }

    const data = await Reading.find({
      datasetId: activeDsId
    })
      .sort({
        time: -1
      })
      .limit(100);

    res.json(data);
  } catch (error) {
    console.error("Get data error:", error);

    res.status(500).json({
      error: "Could not load data"
    });
  }
});

// ================= START SERVER =================

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("Server running on port", PORT);
});