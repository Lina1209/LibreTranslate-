FROM libretranslate/libretranslate:latest

# Render exposes the public HTTP service on port 10000.
EXPOSE 10000

# The current Render Free instance has a 512 MiB memory limit. Keep only the
# Russian <-> English pair loaded so the model runtime can fit that limit.
# Additional language pairs must be enabled only after memory capacity is raised
# and the expanded catalogue passes a live startup/translation test.
CMD ["--host", "0.0.0.0", "--port", "10000", "--update-models", "--load-only", "en,ru", "--threads", "1", "--req-limit", "10", "--batch-limit", "4", "--char-limit", "5000", "--disable-web-ui"]
