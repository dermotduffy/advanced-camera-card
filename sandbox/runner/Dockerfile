ARG PLAYWRIGHT_VERSION
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble AS runner

# Recordings need an ffmpeg that writes WebP, which Playwright's bundled one
# cannot.
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

# The dev container (see `.devcontainer/`) adds Volta, which installs the Node
# and Yarn versions that `package.json` pins.
FROM runner AS dev

RUN apt-get update \
  && apt-get install --yes --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*

USER ubuntu
ENV VOLTA_HOME=/home/ubuntu/.volta
ENV PATH=${VOLTA_HOME}/bin:${PATH}
RUN curl -fsSL https://get.volta.sh | bash -s -- --skip-setup

# The mount point for the host's end-to-end cache is created here as `ubuntu`,
# because Docker would create a missing one as root.
RUN mkdir -p /home/ubuntu/.cache/advanced-camera-card/e2e
