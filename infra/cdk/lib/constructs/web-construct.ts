import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Aws, Duration, Fn, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';
import type { OmniStage } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_WEB_DIST_PATH = path.resolve(__dirname, '../../../../apps/web/dist');

const SPA_REWRITE_FUNCTION_CODE = `
function handler(event) {
  var request = event.request;
  var uri = request.uri;

  if (uri.startsWith('/api/')) {
    return request;
  }

  var lastSlash = uri.lastIndexOf('/');
  var lastSegment = lastSlash >= 0 ? uri.slice(lastSlash + 1) : uri;
  if (lastSegment.indexOf('.') === -1) {
    request.uri = '/index.html';
  }

  return request;
}
`.trim();

export interface WebConstructProps {
  readonly stage: OmniStage;
  readonly httpApi: apigwv2.IHttpApi;
  readonly userPoolId: string;
  readonly userPoolClientId: string;
  readonly webDistPath?: string;
}

export class WebConstruct extends Construct {
  public readonly webBucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;
  public readonly spaRewriteFunction: cloudfront.Function;

  constructor(scope: Construct, id: string, props: WebConstructProps) {
    super(scope, id);

    const isProd = props.stage === 'prod';
    const stack = Stack.of(this);
    const removalPolicy = isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    this.webBucket = new s3.Bucket(this, 'WebBucket', {
      bucketName: `omni-web-${props.stage}-${Aws.ACCOUNT_ID}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy,
      autoDeleteObjects: !isProd,
    });

    this.spaRewriteFunction = new cloudfront.Function(
      this,
      'SpaRewriteFunction',
      {
        functionName: `omni-spa-rewrite-${props.stage}`,
        runtime: cloudfront.FunctionRuntime.JS_2_0,
        code: cloudfront.FunctionCode.fromInline(SPA_REWRITE_FUNCTION_CODE),
      },
    );

    const noCacheHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
      this,
      'NoCacheHeadersPolicy',
      {
        responseHeadersPolicyName: `omni-no-cache-${props.stage}`,
        securityHeadersBehavior: {
          contentTypeOptions: { override: true },
          frameOptions: {
            frameOption: cloudfront.HeadersFrameOption.DENY,
            override: true,
          },
          referrerPolicy: {
            referrerPolicy:
              cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
            override: true,
          },
          strictTransportSecurity: {
            accessControlMaxAge: Duration.days(365),
            includeSubdomains: true,
            override: true,
          },
        },
        customHeadersBehavior: {
          customHeaders: [
            {
              header: 'Cache-Control',
              value: 'no-cache',
              override: true,
            },
          ],
        },
      },
    );

    const immutableAssetsHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
      this,
      'ImmutableAssetsHeadersPolicy',
      {
        responseHeadersPolicyName: `omni-immutable-assets-${props.stage}`,
        securityHeadersBehavior: {
          contentTypeOptions: { override: true },
        },
        customHeadersBehavior: {
          customHeaders: [
            {
              header: 'Cache-Control',
              value: 'public, max-age=31536000, immutable',
              override: true,
            },
          ],
        },
      },
    );

    const webOrigin = origins.S3BucketOrigin.withOriginAccessControl(
      this.webBucket,
    );
    const apiDomainName = Fn.parseDomainName(props.httpApi.apiEndpoint);
    const apiOrigin = new origins.HttpOrigin(apiDomainName, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
    });

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `Omni PWA (${props.stage})`,
      defaultRootObject: 'index.html',
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: webOrigin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        responseHeadersPolicy: noCacheHeadersPolicy,
        functionAssociations: [
          {
            function: this.spaRewriteFunction,
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
          },
        ],
      },
      additionalBehaviors: {
        '/assets/*': {
          origin: webOrigin,
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          responseHeadersPolicy: immutableAssetsHeadersPolicy,
        },
        '/api/*': {
          origin: apiOrigin,
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy:
            cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
      },
    });

    const webDistPath = props.webDistPath ?? DEFAULT_WEB_DIST_PATH;

    new s3deploy.BucketDeployment(this, 'DeployWebApp', {
      sources: [
        s3deploy.Source.asset(webDistPath),
        s3deploy.Source.jsonData('config.json', {
          region: stack.region,
          userPoolId: props.userPoolId,
          userPoolClientId: props.userPoolClientId,
          apiBaseUrl: '/api/v1',
        }),
      ],
      destinationBucket: this.webBucket,
      distribution: this.distribution,
      distributionPaths: [
        '/index.html',
        '/sw.js',
        '/manifest.webmanifest',
        '/config.json',
      ],
      prune: true,
    });
  }
}
