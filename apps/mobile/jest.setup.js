// The app refuses to start without an API URL; tests get a fake one.
process.env.EXPO_PUBLIC_API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://api.example.test';
