import { type SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import type { UrlIngestMessage } from '@omni/shared';

export interface IngestQueuePublisher {
  enqueueUrlIngest(message: UrlIngestMessage): Promise<void>;
}

export class AwsSqsIngestQueuePublisher implements IngestQueuePublisher {
  constructor(
    private readonly sqs: SQSClient,
    private readonly queueUrl: string,
  ) {}

  async enqueueUrlIngest(message: UrlIngestMessage): Promise<void> {
    if (!this.queueUrl) {
      throw new Error('INGEST_QUEUE_URL is not configured');
    }
    await this.sqs.send(
      new SendMessageCommand({
        QueueUrl: this.queueUrl,
        MessageBody: JSON.stringify(message),
      }),
    );
  }
}
