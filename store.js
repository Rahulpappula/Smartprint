const fs = require("node:fs/promises");
const path = require("node:path");

const dataDirectory = process.env.PRINTF_DATA_DIR
  ? path.resolve(process.env.PRINTF_DATA_DIR)
  : path.join(__dirname, "data");
const storePath = path.join(dataDirectory, "store.json");
let state;
let mutationQueue = Promise.resolve();

async function initialize() {
  await fs.mkdir(dataDirectory, { recursive: true });
  try {
    const savedState = JSON.parse(await fs.readFile(storePath, "utf8"));
    if (!Array.isArray(savedState.shops) || !Array.isArray(savedState.orders) || !Array.isArray(savedState.sessions)) {
      throw new Error("PrintFree data file has an invalid format.");
    }
    state = savedState;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    state = { shops: [], orders: [], sessions: [] };
    await persist(state);
  }
}

async function persist(nextState) {
  const temporaryPath = `${storePath}.${process.pid}.tmp`;
  await fs.writeFile(temporaryPath, JSON.stringify(nextState, null, 2), "utf8");
  await fs.rename(temporaryPath, storePath);
}

function getState() {
  if (!state) throw new Error("PrintFree storage has not been initialized.");
  return structuredClone(state);
}

function updateState(update) {
  const operation = mutationQueue.then(async () => {
    const nextState = getState();
    const result = await update(nextState);
    await persist(nextState);
    state = nextState;
    return structuredClone(result);
  });
  mutationQueue = operation.catch(() => {});
  return operation;
}

module.exports = { getState, initialize, updateState };
