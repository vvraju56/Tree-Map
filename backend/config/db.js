'use strict';

const mongoose = require('mongoose');

/**
 * Establish the single Mongoose connection used by the whole API.
 * Connection events are logged once so operators can see reconnects clearly.
 */
let listenersAttached = false;

function attachListeners() {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    console.log('[kinmap][db] connected to MongoDB');
  });
  mongoose.connection.on('disconnected', () => {
    console.warn('[kinmap][db] disconnected from MongoDB — mongoose will retry');
  });
  mongoose.connection.on('error', (error) => {
    console.error('[kinmap][db] connection error:', error && error.message ? error.message : error);
  });
}

async function connectDB(uri = process.env.MONGODB_URI) {
  mongoose.set('strictQuery', true);
  attachListeners();

  if (!uri) {
    throw new Error('MONGODB_URI is not configured. Add it to backend/.env (see .env.example).');
  }

  if (mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2) {
    return mongoose.connection;
  }

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    // Deprecation-safe defaults; keep the app quiet on modern drivers.
    retryWrites: true,
  });

  return mongoose.connection;
}

async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log('[kinmap][db] connection closed');
  }
}

/** Health check reads the live Mongoose state, not the startup result. */
const isMongoLive = () => mongoose.connection.readyState === 1;

module.exports = { connectDB, disconnectDB, isMongoLive };
