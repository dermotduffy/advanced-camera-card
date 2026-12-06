export default {
  // allure-playwright adds these labels to every test to name the machine, the
  // runner and the test file, which do not explain a failure.
  hideLabels: [
    'framework',
    'host',
    'language',
    'package',
    'suite',
    'thread',
    'titlePath',
  ],

  plugins: {
    awesome: {
      // Write one file with every attachment embedded (allows GitHub to open in
      // the browser vs needing a zip file).
      options: { singleFile: true },
    },
  },
};
