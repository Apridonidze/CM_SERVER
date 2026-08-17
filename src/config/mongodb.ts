import "dotenv/config";
import { Db, MongoClient } from "mongodb";

let client: MongoClient | undefined;
let connectionPromise: Promise<Db> | undefined;

function getMongoUri(): string {
  const uri = process.env.MONGO_URI?.trim();

  if (!uri) throw new Error("MONGO_URI is not configured");
  if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
    throw new Error('MONGO_URI must start with "mongodb://" or "mongodb+srv://"');
  }
  return uri;
}

export function connectMongoDB(): Promise<Db> {
  if (connectionPromise) return connectionPromise;

  client = new MongoClient(getMongoUri());
  const pendingClient = client;

  connectionPromise = pendingClient.connect()
    .then((connectedClient) => connectedClient.db(process.env.MONGO_DB_NAME?.trim() || undefined))
    .catch((error: unknown) => {
      if (client === pendingClient) client = undefined;
      connectionPromise = undefined;
      throw error;
    });

  return connectionPromise;
}

export async function disconnectMongoDB(): Promise<void> {
  const activeClient = client;
  client = undefined;
  connectionPromise = undefined;
  await activeClient?.close();
}

export const getDatabase = connectMongoDB;
