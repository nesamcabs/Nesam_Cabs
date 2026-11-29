// Vercel Queues consumer (private: no public URL; only Vercel's queue infrastructure can invoke it, see vercel.json
// experimentalTriggers). A message is published by priorityDispatch.scheduleAdvance with a delay equal to the first stage,
// and opens the duty to every eligible driver at the deadline. Delivery is at-least-once; advancePriorityDispatch is idempotent.
const { QueueClient } = require('@vercel/queue');
const { handlePriorityQueueMessage } = require('../../lib/priorityDispatch');

module.exports = new QueueClient().handleNodeCallback(
  async (message) => {
    await handlePriorityQueueMessage(message);
  },
  {
    // A message that arrives a moment early is retried within seconds, not the default minute; a broken one stops after a while.
    retry: (_error, metadata) => (metadata.deliveryCount > 12 ? { acknowledge: true } : { afterSeconds: Math.min(30, 2 * metadata.deliveryCount) }),
  },
);
