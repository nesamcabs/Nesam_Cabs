// The server functions a client may call by name through the HTTP API (api/call/[name]).
//
// This is an explicit allow-list: Firestore triggers, the scheduler and webhooks are
// exported from index.ts too, but must never be reachable as client-callable endpoints.
import * as fns from './index';
import { createRazorpayOrder, verifyRazorpayPayment } from './payments';
import { reconcile } from './reconcile';

export interface CallableLike {
  run(request: {
    data: unknown;
    auth?: { uid: string; token: Record<string, unknown> };
    rawRequest?: unknown;
    acceptsStreaming?: boolean;
  }): unknown;
}

export const CALLABLES: Readonly<Record<string, CallableLike>> = Object.freeze({
  // bookings
  createBooking: fns.createBooking,
  refreshPublicContent: fns.refreshPublicContent,
  createAdminBooking: fns.createAdminBooking,
  overrideBookingFare: fns.overrideBookingFare,
  approveBooking: fns.approveBooking,
  rejectBooking: fns.rejectBooking,
  cancelBooking: fns.cancelBooking,
  runBookingAutoCancel: fns.runBookingAutoCancel,
  updateRefund: fns.updateRefund,
  assignDriver: fns.assignDriver,
  acknowledgeUnassignedAlert: fns.acknowledgeUnassignedAlert,
  migrateMarketplaceVisibility: fns.migrateMarketplaceVisibility,
  backfillFulfilmentRoute: fns.backfillFulfilmentRoute,
  // money
  recordPayment: fns.recordPayment,
  voidPayment: fns.voidPayment,
  saveFareAdjustment: fns.saveFareAdjustment,
  savePlatformFee: fns.savePlatformFee,
  saveBookingRules: fns.saveBookingRules,
  saveSelfieRules: fns.saveSelfieRules,
  savePartnerRules: fns.savePartnerRules,
  saveNightAllowance: fns.saveNightAllowance,
  saveTariffConfig: fns.saveTariffConfig,
  saveTariffSection: fns.saveTariffSection,
  saveLocalFares: fns.saveLocalFares,
  saveFixedRouteFare: fns.saveFixedRouteFare,
  saveServiceRule: fns.saveServiceRule,
  setServiceRuleStatus: fns.setServiceRuleStatus,
  quoteBooking: fns.quoteBooking,
  requestPartnerPayout: fns.requestPartnerPayout,
  rebuildPartnerLedger: fns.rebuildPartnerLedger,
  officeWalletAdjustment: fns.officeWalletAdjustment,
  updateSettlement: fns.updateSettlement,
  createRazorpayOrder,
  verifyRazorpayPayment,
  createBookingPaymentLink: fns.createBookingPaymentLink,
  reconcile,
  generateGstDocuments: fns.generateGstDocuments,
  issueGstInvoice: fns.issueGstInvoice,
  voidGstInvoice: fns.voidGstInvoice,
  issueGstCreditNote: fns.issueGstCreditNote,
  verifyGstin: fns.verifyGstin,
  saveGstRegistrations: fns.saveGstRegistrations,
  getGstStatus: fns.getGstStatus,
  // trips
  getCustomerContact: fns.getCustomerContact,
  getCustomerDirectory: fns.getCustomerDirectory,
  getCustomerSavedPlaces: fns.getCustomerSavedPlaces,
  findCustomerByMobile: fns.findCustomerByMobile,
  revealCustomerNumber: fns.revealCustomerNumber,
  revealEnquiryNumber: fns.revealEnquiryNumber,
  getCustomerNumberViews: fns.getCustomerNumberViews,
  exportCustomerNumbers: fns.exportCustomerNumbers,
  saveCustomerProfile: fns.saveCustomerProfile,
  updateBookingContact: fns.updateBookingContact,
  migrateBookingContacts: fns.migrateBookingContacts,
  advanceTrip: fns.advanceTrip,
  overrideReachedPickup: fns.overrideReachedPickup,
  officeCloseTrip: fns.officeCloseTrip,
  verifyBoarding: fns.verifyBoarding,
  createCaptureSession: fns.createCaptureSession,
  getSlotChallenge: fns.getSlotChallenge,
  submitCapturePhoto: fns.submitCapturePhoto,
  finalizeVehicleVerification: fns.finalizeVehicleVerification,
  // marketplace
  awardMarketplaceBid: fns.awardMarketplaceBid,
  rejectMarketplaceBid: fns.rejectMarketplaceBid,
  postBookingToMarketplace: fns.postBookingToMarketplace,
  assignIndependentDriver: fns.assignIndependentDriver,
  assignVendor: fns.assignVendor,
  vendorAssignDriver: fns.vendorAssignDriver,
  // local duty (continuous local orders for fleet drivers)
  localDutyOptions: fns.localDutyOptions,
  createLocalShift: fns.createLocalShift,
  endLocalShift: fns.endLocalShift,
  officeLocalDuty: fns.officeLocalDuty,
  localShiftAction: fns.localShiftAction,
  localShiftBoard: fns.localShiftBoard,
  localShiftPing: fns.localShiftPing,
  nearbyLocalDrivers: fns.nearbyLocalDrivers,
  driverPresencePing: fns.driverPresencePing,
  takeLocalOrder: fns.takeLocalOrder,
  releaseLocalOrder: fns.releaseLocalOrder,
  findPartnerDriver: fns.findPartnerDriver,
  findPartnerVehicle: fns.findPartnerVehicle,
  requestDriverLink: fns.requestDriverLink,
  requestVehicleLink: fns.requestVehicleLink,
  adminCreatePartnerLink: fns.adminCreatePartnerLink,
  verifyPartnerLinkOtp: fns.verifyPartnerLinkOtp,
  resendPartnerLinkOtp: fns.resendPartnerLinkOtp,
  requestPartnerLinkHelp: fns.requestPartnerLinkHelp,
  cancelPartnerLink: fns.cancelPartnerLink,
  decidePartnerLink: fns.decidePartnerLink,
  claimMarketplaceDuty: fns.claimMarketplaceDuty,
  // driver priority dispatch
  declineDispatchOffer: fns.declineDispatchOffer,
  priorityDispatchTick: fns.priorityDispatchTick,
  savePriorityDispatchSettings: fns.savePriorityDispatchSettings,
  previewPriorityRanking: fns.previewPriorityRanking,
  driverActivityPing: fns.driverActivityPing,
  getDriverActivity: fns.getDriverActivity,
  getVendorReliability: fns.getVendorReliability,
  setRatingScoreExclusion: fns.setRatingScoreExclusion,
  submitMarketplaceBid: fns.submitMarketplaceBid,
  withdrawMarketplaceBid: fns.withdrawMarketplaceBid,
  // penalties
  issuePenalty: fns.issuePenalty,
  transitionPenalty: fns.transitionPenalty,
  acknowledgePenalty: fns.acknowledgePenalty,
  disputePenalty: fns.disputePenalty,
  // partner requests & partner operations
  requestDutyCancellation: fns.requestDutyCancellation,
  submitPartnerRequest: fns.submitPartnerRequest,
  decidePartnerRequest: fns.decidePartnerRequest,
  acknowledgeAssignment: fns.acknowledgeAssignment,
  setVehicleAvailability: fns.setVehicleAvailability,
  createWalletRecharge: fns.createWalletRecharge,
  verifyWalletRecharge: fns.verifyWalletRecharge,
  getDuesSummary: fns.getDuesSummary,
  recordExtraUsage: fns.recordExtraUsage,
  reviewExtraUsage: fns.reviewExtraUsage,
  createDuesPayment: fns.createDuesPayment,
  verifyDuesPayment: fns.verifyDuesPayment,
  setSecurityDeposit: fns.setSecurityDeposit,
  requestDepositRefund: fns.requestDepositRefund,
  createDepositPayment: fns.createDepositPayment,
  verifyDepositPayment: fns.verifyDepositPayment,
  // payment gateway (Razorpay) options, status, office switch and refunds
  getPaymentOptions: fns.getPaymentOptions,
  getPaymentChoiceSettings: fns.getPaymentChoiceSettings,
  savePaymentChoiceSettings: fns.savePaymentChoiceSettings,
  getPaymentGatewayStatus: fns.getPaymentGatewayStatus,
  setOnlinePayments: fns.setOnlinePayments,
  refundGatewayPayment: fns.refundGatewayPayment,
  // identity, legal, security
  reportSecurityEvent: fns.reportSecurityEvent,
  getIntegrityNonce: fns.getIntegrityNonce,
  verifyDeviceIntegrity: fns.verifyDeviceIntegrity,
  sendVerificationCode: fns.sendVerificationCode,
  verifyCustomerCode: fns.verifyCustomerCode,
  getLegalStatus: fns.getLegalStatus,
  acceptLegalDocuments: fns.acceptLegalDocuments,
  publishLegalDocument: fns.publishLegalDocument,
  saveLegalDraft: fns.saveLegalDraft,
  seedLegalDocuments: fns.seedLegalDocuments,
  // staff & partners
  approveAdminRequest: fns.approveAdminRequest,
  rejectAdminRequest: fns.rejectAdminRequest,
  updateAdminAccess: fns.updateAdminAccess,
  saveStaffRole: fns.saveStaffRole,
  deleteStaffRole: fns.deleteStaffRole,
  migrateLegacyAdmins: fns.migrateLegacyAdmins,
  saveStaffProfile: fns.saveStaffProfile,
  resetStaffPassword: fns.resetStaffPassword,
  setStaffStatus: fns.setStaffStatus,
  getStaffBookings: fns.getStaffBookings,
  revokeStaffSessions: fns.revokeStaffSessions,
  requestVendorRegistration: fns.requestVendorRegistration,
  issueVendorInvitation: fns.issueVendorInvitation,
  revokeVendorInvitation: fns.revokeVendorInvitation,
  redeemVendorInvitation: fns.redeemVendorInvitation,
  lookupVehicleByRegistration: fns.lookupVehicleByRegistration,
  // one licence one Driver ID, one registration number one Car ID (identityRegistration.ts)
  submitDriverRegistration: fns.submitDriverRegistration,
  createDriverInvite: fns.createDriverInvite,
  revokeDriverInvite: fns.revokeDriverInvite,
  officeCreateDriver: fns.officeCreateDriver,
  changeDriverLicence: fns.changeDriverLicence,
  changeDriverCab: fns.changeDriverCab,
  registerVehicle: fns.registerVehicle,
  changeVehicleNumber: fns.changeVehicleNumber,
  attachDriverVehicle: fns.attachDriverVehicle,
  backfillIdentityClaims: fns.backfillIdentityClaims,
  // notifications
  sendNotification: fns.sendNotification,
  sendNoticeCampaign: fns.sendNoticeCampaign,
  retryFailedDeliveries: fns.retryFailedDeliveries,
  saveNotificationSounds: fns.saveNotificationSounds,
  // enquiries & multicity quotes
  submitMulticityEnquiry: fns.submitMulticityEnquiry,
  acceptEnquiryQuote: fns.acceptEnquiryQuote,
  getCustomerEnquiries: fns.getCustomerEnquiries,
  priceMulticityEnquiry: fns.priceMulticityEnquiry,
  convertMulticityEnquiry: fns.convertMulticityEnquiry,
  // support & AI chatbot
  submitSupportRequest: fns.submitSupportRequest,
  updateSupportRequest: fns.updateSupportRequest,
  requestAccountDeletion: fns.requestAccountDeletion,
  chatWithBot: fns.chatWithBot,
  searchGooglePlaces: fns.searchGooglePlaces,
  reverseGoogleGeocode: fns.reverseGoogleGeocode,
  getGoogleRoute: fns.getGoogleRoute,
  // local taxi
  rateDriver: fns.rateDriver, reviewDriverRating: fns.reviewDriverRating,
  customerDriverPhotos: fns.customerDriverPhotos,
});

/** Names whose result changes a booking, so the booking is reconciled right after the call. */
export const BOOKING_ID_FIELDS = ['bookingId', 'requestId', 'tripId', 'id'] as const;

/** Callables that create / change bookings or payout requests (reconciled after success). */
export const RECONCILES_BOOKING = new Set([
  'createBooking', 'createAdminBooking', 'overrideBookingFare', 'approveBooking', 'rejectBooking', 'cancelBooking', 'updateRefund',
  'assignDriver', 'recordPayment', 'voidPayment', 'advanceTrip', 'overrideReachedPickup', 'officeCloseTrip', 'verifyBoarding', 'awardMarketplaceBid', 'rejectMarketplaceBid', 'postBookingToMarketplace',
  'assignIndependentDriver', 'assignVendor', 'vendorAssignDriver', 'claimMarketplaceDuty', 'submitMarketplaceBid', 'withdrawMarketplaceBid', 'finalizeVehicleVerification',
  'requestDutyCancellation', 'acknowledgeAssignment', 'reviewExtraUsage', 'takeLocalOrder', 'releaseLocalOrder', 'officeLocalDuty', 'verifyRazorpayPayment', 'refundGatewayPayment',
]);
export const RECONCILES_PAYOUT = new Set(['requestPartnerPayout']);

/** Callables a signed-out visitor may use: read-only fare quotes, support requests, and AI chatbot. */
export const PUBLIC_CALLABLES: ReadonlySet<string> = new Set(['quoteBooking', 'chatWithBot', 'submitSupportRequest', 'searchGooglePlaces', 'reverseGoogleGeocode', 'getGoogleRoute', 'nearbyLocalDrivers']);
