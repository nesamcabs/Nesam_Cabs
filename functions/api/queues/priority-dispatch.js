// Vercel Queues consumer (private: no public URL; only Vercel's queue infrastructure can invoke it, see vercel.json
// experimentalTriggers). A message is published by priorityDispatch.scheduleAdvance with a delay equal to the first stage,
// and opens the duty to every eligible driver at the deadline. Delivery is at-least-once; advancePriorityDispatch is idempotent.
const { QueueClient } = require('@vercel/queue');
const { handlePriorityQueueMessage } = require('../../lib/priorityDispatch');
const { sendDepositWave } = require('../../lib/jobs');
const { handleHeartbeatMessage, HEARTBEAT_KIND } = require('../../lib/heartbeat');

module.exports = new QueueClient().handleNodeCallback(
  async (message) => {
    // The server's clock (src/heartbeat.ts): every 10 minutes the periodic jobs, whether or not the admin panel is open.
    if (message && message.kind === HEARTBEAT_KIND) {
      await handleHeartbeatMessage(message);
      return;
    }
    // Security Deposit → "Paid first": the later notice for partners who have not paid (src/depositWave.ts).
    if (message && message.kind === 'deposit-wave') {
      if ((await sendDepositWave(String(message.bookingId))).early) throw new Error('deposit wave not due yet');
      return;
    }
    await handlePriorityQueueMessage(message);
  },
  {
    // A message that arrives a moment early is retried within seconds, not the default minute; a broken one stops after a while.
    retry: (_error, metadata) => (metadata.deliveryCount > 12 ? { acknowledge: true } : { afterSeconds: Math.min(30, 2 * metadata.deliveryCount) }),
  },
);
