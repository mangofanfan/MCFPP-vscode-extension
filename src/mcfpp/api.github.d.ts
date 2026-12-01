interface ApiGithubReleaseAsset {
  browser_download_url: string;
  content_type: string;
  created_at: Date;
  digest: string;
  download_count: string;
  name: string;
  size: number;
  updated_at: Date;
  url: string;
}

interface ApiGithubRelease {
  assets: ApiGithubReleaseAsset[];
  body: string;
  created_at: Date;
  draft: boolean;
  name: string;
  prerelease: boolean;
  published_at: Date;
  tag_name: string;
  tarball_url: string;
  target_commitish: string;
  updated_at: Date;
  upload_url: string;
  url: string;
  zipball_url: string;
}
