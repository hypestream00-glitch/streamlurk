const DEFAULT_GH_OWNER = 'hypestream00-glitch';
const DEFAULT_GH_REPO = 'streamlurk';

const publish = [
  {
    provider: 'github',
    owner: process.env.GH_OWNER ?? DEFAULT_GH_OWNER,
    repo: process.env.GH_REPO ?? DEFAULT_GH_REPO,
    releaseType: 'release'
  }
];

export default {
  appId: 'com.streamlurk.app',
  productName: 'StreamLurk',
  files: ['out/**/*', 'package.json'],
  directories: {
    output: 'dist',
    buildResources: 'build'
  },
  artifactName: 'StreamLurk-${version}-${arch}.${ext}',
  publish,
  generateUpdatesFilesForAllChannels: true,
  win: {
    icon: 'build/icon.ico',
    target: [
      {
        target: 'nsis',
        arch: ['x64']
      },
      {
        target: 'portable',
        arch: ['x64']
      }
    ]
  },
  protocols: [
    {
      name: 'StreamLurk OAuth',
      schemes: ['streamlurk']
    }
  ],
  nsis: {
    oneClick: true,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    runAfterFinish: true,
    deleteAppDataOnUninstall: false
  },
  portable: {
    artifactName: 'StreamLurk-${version}-portable.${ext}'
  }
};