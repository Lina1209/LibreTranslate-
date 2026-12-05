FROM libretranslate/libretranslate:latest

# Render exposes the public HTTP service on port 10000.
EXPOSE 10000

# Diagnostic memory profile only: keep the two directions needed for the
# primary English <-> Russian and English <-> French checks.
# This branch is not connected to the production Render service.
CMD ["--host", "0.0.0.0", "--port", "10000", "--update-models", "--load-only", "en,ru,fr", "--threads", "1", "--req-limit", "10", "--batch-limit", "1", "--char-limit", "1500", "--disable-web-ui"]
