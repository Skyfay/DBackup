### 🧪 Tests

- **tests**: The test setup cleans up the session store of better-auth at the end of every file. Its delayed cleanup could fire after jsdom was gone and fail a run whose tests all passed.
