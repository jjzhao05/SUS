# SUS

Our entry for the [Cloud9 x JetBrains: Sky's The Limit Hackathon 2026](https://cloud9.devpost.com/).

## Data

The project uses official esports match data from [GRID](https://grid.gg), provided for the hackathon in Cloud9's [data starter repo](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter). No API key is needed.

Clone it into the root of this repo (about 1.4 GB of data). The folder is in `.gitignore`:

```
git clone --depth 1 https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
```

```
sus/                                   <- this repo
└── stl-hackathon-2026-grid-starter/   <- data, ignored by git
```

To keep the data somewhere else, set the `STL_DATA_DIR` environment variable to its path.

The data is licensed only for building a hackathon project and may not be redistributed. Do not commit it, or any files extracted from it, to this repo. See the data repo's [license](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter/blob/main/LICENSE.md).
