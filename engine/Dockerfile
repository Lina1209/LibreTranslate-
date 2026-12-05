FROM libretranslate/libretranslate:latest

# Render exposes the public HTTP service on port 10000.
EXPOSE 10000

# Keep the first release to a practical multilingual set for the current
# Render Free instance. Argos installs the available model directions for
# these language codes; the API reports the directions actually installed.
CMD ["--host", "0.0.0.0", "--port", "10000", "--update-models", "--load-only", "en,ru,es,fr,de,pt,zh,tr,ar,hi,uk,ky", "--threads", "2", "--req-limit", "30", "--batch-limit", "8", "--char-limit", "5000", "--disable-web-ui"]
