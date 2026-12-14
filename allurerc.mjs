export default {
  // Where `allure run` finds results: one directory per Vitest suite, and the
  // end-to-end tests' directory.
  resultsDir: ['.vitest/allure-results/*', '.playwright/results/allure-results'],

  output: '.allure-report',

  // The reporters add these labels to every test to name the machine, the
  // runner and the test file, which do not explain a failure.
  hideLabels: [
    'framework',
    'host',
    'language',
    'package',
    'parentSuite',
    'subSuite',
    'suite',
    'thread',
    'titlePath',
  ],

  plugins: {
    awesome: {
      options: {
        // Write one file with every attachment embedded (allows GitHub to open
        // in the browser vs needing a zip file).
        singleFile: true,

        // List each suite (unit, browser, dist, e2e) first, with its test
        // files below it.
        groupBy: ['layer'],
        appendTitlePath: true,
      },
    },
  },
};
