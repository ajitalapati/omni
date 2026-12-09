import type { StackProps } from 'aws-cdk-lib';

export type OmniStage = 'dev' | 'prod';

export interface OmniStackProps extends StackProps {
  readonly stage: OmniStage;
  /**
   * Optional override for the built Vite web directory (defaults to apps/web/dist).
   */
  readonly webDistPath?: string;
  /**
   * Optional additional CORS origins (e.g. a custom domain) allowed to upload/fetch from the content bucket.
   */
  readonly extraCorsOrigins?: readonly string[];
}
