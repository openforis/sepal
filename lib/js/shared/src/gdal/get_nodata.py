import json
import math
import sys
from osgeo import gdal
from osgeo.gdalconst import GA_ReadOnly

gdal.UseExceptions()


# Each file's NoData value per band: null where a band declares none, "NaN" for a NaN, which JSON cannot hold.
def get_nodata(paths):
    return {path: band_nodata(path) for path in paths}


def band_nodata(path):
    ds = gdal.Open(path, GA_ReadOnly)
    values = [ds.GetRasterBand(i + 1).GetNoDataValue() for i in range(0, ds.RasterCount)]
    return ['NaN' if value is not None and math.isnan(value) else value for value in values]


if __name__ == '__main__':
    print(json.dumps(get_nodata(sys.argv[1:])))
