# Earth OS — Project Brief

## Overview

Earth OS is an interactive planetary intelligence application for exploring environmental information on a 3D globe. It brings geographic exploration, historical event records, environmental data layers, and analytical charts into one workspace.

## The problem

Environmental information is often split across separate maps, datasets, and tools. That makes it harder to move from a global pattern to a specific place, understand an event in context, or compare trends across datasets.

## The solution

Earth OS lets users explore the globe, select a location, switch between supported environmental layers, inspect available records, and open analytics views for supported datasets.

## Main capabilities

- **Earth Explorer:** Interactive Cesium globe with selectable locations, geographic context, and environmental layers.
- **Environmental layers:** Weather, air quality, carbon emissions, earthquakes, wildfires, water and oceans, and vegetation. Data availability varies by layer and source.
- **Historical Earth:** Searchable, filterable map of historical environmental and human events, with event details and source context.
- **Analytics Studio:** Dedicated analysis views for carbon emissions, vegetation change, weekly wildfire burned area, and coastal sea-level impact scenarios. Includes comparisons, charts, filters, and a combined dashboard.
- **Location intelligence:** Location selection connects the map to available local weather, air quality, hydrology, and other location-based information.

## Data and sources

The project combines supplied datasets with external feeds. Examples include:

- Carbon emissions reference archive
- Deforestation and agriculture archive
- Weekly wildfire burned-area archive
- Coastal sea-level-rise impact archive
- USGS earthquake data
- NASA FIRMS active-fire detections
- Open-Meteo weather, air-quality, flood, and marine data
- OpenStreetMap location and waterway information
- A supplied historical events dataset

Live API availability depends on the source service, network access, and required credentials. Some datasets are historical archives rather than live measurements or forecasts.

## Who it can help

- Students and educators exploring environmental systems and historical events
- Researchers and analysts comparing place-based environmental datasets
- Planners and communicators preparing a geographic briefing
- General audiences looking for an interactive way to explore Earth data

## Practical value

Earth OS gives users one geographic starting point for several environmental topics. They can select a place, inspect relevant information, and compare supported datasets without switching between separate map interfaces.

## Current limitation

The Future Earth interface includes emissions-pathway and variable controls, but projected values are not connected yet. It should be presented as a prototype or planned capability, not as a functioning climate forecast.

## Short presentation description

> Earth OS is an interactive environmental exploration and analysis workspace. It connects a 3D globe with historical events, environmental layers, and analytics so users can investigate Earth data by place and compare supported trends in one interface.
