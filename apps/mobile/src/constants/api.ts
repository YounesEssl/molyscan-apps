// No fallback on purpose: an OTA update once shipped a local dev address and
// cut every user off. A missing URL must fail loudly, never silently.
const baseURL = process.env.EXPO_PUBLIC_API_URL;
if (!baseURL) {
  throw new Error('EXPO_PUBLIC_API_URL is not set: add it to apps/mobile/.env or the EAS environment.');
}

export const API_CONFIG = {
  baseURL,
  timeout: 10000,
};

export const ENDPOINTS = {
  features: '/features',
  auth: {
    login: '/auth/login',
    register: '/auth/register',
    me: '/auth/me',
    refresh: '/auth/refresh',
    forgotPassword: '/auth/forgot-password',
    resetPassword: '/auth/reset-password',
    deleteAccount: '/users/me',
  },
  departments: {
    list: '/departments',
  },
  products: {
    search: '/products/search',
    byBarcode: '/products/barcode',
    detail: (id: string) => `/products/${id}`,
    pimDocumentsByName: (name: string) => `/products/pim/by-name/${encodeURIComponent(name)}/documents`,
    pimDocumentContent: (id: string) => `/products/pim/documents/${id}/content`,
  },
  scans: {
    list: '/scans',
    analyzeImage: '/scans/analyze-image',
    detail: (id: string) => `/scans/${id}`,
    delete: (id: string) => `/scans/${id}`,
    conversations: (id: string) => `/scans/${id}/conversations`,
    equivalentFeedback: (id: string) => `/scans/${id}/equivalent-feedback`,
  },
  chat: {
    conversations: '/chat/conversations',
    messages: (conversationId: string) => `/chat/conversations/${conversationId}/messages`,
    send: (conversationId: string) => `/chat/conversations/${conversationId}/messages`,
  },
  workflows: {
    list: '/workflows',
    create: '/workflows',
    detail: (id: string) => `/workflows/${id}`,
    approve: (id: string) => `/workflows/${id}/approve`,
    reject: (id: string) => `/workflows/${id}/reject`,
  },
  exports: {
    generate: '/exports/generate',
    list: '/exports',
    download: (id: string) => `/exports/${id}/download`,
  },
  voiceNotes: {
    list: '/voice-notes',
    create: '/voice-notes',
    detail: (id: string) => `/voice-notes/${id}`,
    resync: (id: string) => `/voice-notes/${id}/resync`,
  },
  crm: {
    credentials: '/crm/credentials',
    credentialsStatus: '/crm/credentials/status',
    companies: '/crm/companies',
    contacts: '/crm/contacts',
  },
  notifications: {
    list: '/notifications',
    markRead: (id: string) => `/notifications/${id}/read`,
    markAllRead: '/notifications/read-all',
  },
} as const;
