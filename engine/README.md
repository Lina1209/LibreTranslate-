# LibreTranslate engine

This folder contains the self-hosted translation API container.

## Languages

The initial configuration loads English and Russian (en,ru). The standard Argos Translate model index currently lists English-to-Russian and Russian-to-English models, but does not list Kazakh (kk). Do not advertise Kazakh until a compatible Argos model is installed and tested.

## Runtime

The container starts the official libretranslate/libretranslate image on port 10000, disables the built-in web UI, and exposes the JSON API. The initial limits are 30 requests per minute per client, batches of up to 8 texts, and 5,000 characters per request.

## Render

Create a Docker web service from this repository and set the Dockerfile path to engine/Dockerfile, Docker context to engine, region to Frankfurt, and health check path to /health.

The first boot downloads language models and may take several minutes. A free instance has ephemeral storage, so models may need to be downloaded again after a fresh instance is created.
