FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
LABEL reclaimer.owned-proof="cli-anything-catalog-startup"
RUN ["python","-m","pip","install","--no-cache-dir","setuptools","wheel","click","prompt-toolkit","requests","pillow","defusedxml","lxml","pyyaml","platformdirs","packaging","tomli","numpy","psutil","typer","rich","httpx","pydantic","python-dotenv","beautifulsoup4","markdown","urllib3","jsonschema","mutagen","mido","tomlkit","mcp","exa-py","scipy","trimesh","pytest"]
COPY check.py /opt/smoke/check.py
ENTRYPOINT ["python","/opt/smoke/check.py"]
