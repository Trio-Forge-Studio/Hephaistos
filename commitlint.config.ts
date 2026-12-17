export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    // A body paragraph is one line. Git and GitHub wrap it for the reader.
    "body-max-line-length": [0],
    "footer-max-line-length": [0],
  },
};
