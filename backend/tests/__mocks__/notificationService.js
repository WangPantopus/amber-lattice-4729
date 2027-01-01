// Stub notification service — captures calls for assertions
module.exports = {
  // The list of notices reads its rows through this (routes/notifications.js).
  withHomeTaskWords: async (rows) => rows,
  init: jest.fn(),
  deliverStoredGigNotification: jest.fn().mockResolvedValue({ acceptedCount: 1, unresolvedCount: 0 }),
  createNotification: jest.fn(),
  // A device-registered user's Push Notifications switch is on (routes/notifications.js /register).
  isPushEnabled: jest.fn().mockResolvedValue(true),
  createBulkNotifications: jest.fn().mockResolvedValue([]),
  notifyAddressRevealed: jest.fn().mockResolvedValue(undefined),
  notifyConnectionAccepted: jest.fn().mockResolvedValue(null),
  notifyPersonaFollow: jest.fn().mockResolvedValue(undefined),
  notifyPersonaFollowApproved: jest.fn().mockResolvedValue(undefined),
  notifyPersonaBroadcast: jest.fn().mockResolvedValue([]),
  notifyResidencyClaim: jest.fn().mockResolvedValue(null),
  notifyNewOwnershipClaim: jest.fn().mockResolvedValue(null),
  notifyOwnershipDispute: jest.fn().mockResolvedValue(null),
  notifyHomeMemberRemoved: jest.fn().mockResolvedValue(null),
};
