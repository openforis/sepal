import importlib.util
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from osgeo import gdal, osr


spec = importlib.util.spec_from_file_location(
    'stack_time_series', Path(__file__).with_name('stack_time_series.py')
)
stacker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stacker)


class StackTimeSeriesTest(unittest.TestCase):
    def setUp(self):
        self.original_directory = os.getcwd()
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.addCleanup(os.chdir, self.original_directory)
        self.directory = Path(self.temp.name)

    def test_stacks_drive_chips_without_mixing_their_pixels(self):
        self.write_chunks(separators=('-', '-'))

        stacker.stack_time_series(str(self.directory))

        self.assert_chipped_stack()

    def test_stacks_cloud_storage_chips_without_mixing_their_pixels(self):
        self.write_chunks(separators=('', ''))

        stacker.stack_time_series(str(self.directory))

        self.assert_chipped_stack()

    def test_stacks_chunks_using_different_filename_formats(self):
        self.write_chunks(separators=('-', ''))

        stacker.stack_time_series(str(self.directory))

        self.assert_chipped_stack()

    def test_stacks_unsplit_exports(self):
        self.write_chunks(separators=(None, None))

        stacker.stack_time_series(str(self.directory))

        self.assert_stack(
            width=2, height=2,
            pixels=[(11,) * 4, (12,) * 4, (111,) * 4, (112,) * 4],
            tile_count=1
        )

    def test_refuses_chunks_split_into_different_tiles(self):
        self.write_chunks(separators=('-', None))

        with self.assertRaisesRegex(ValueError, r'chunk-.* has no file for tile \d{10}-\d{10}'):
            stacker.stack_time_series(str(self.directory))

    def test_writes_a_sits_file_per_chip_and_date_that_still_reads_its_pixels_once_moved(self):
        self.write_chunks(separators=('-', '-'))
        sits_dir = self.directory / 'sits'

        stacker.stack_time_series(str(self.directory), 'ndvi', str(sits_dir))

        moved_sits_dir = self.move_export() / 'sits'
        self.assertEqual(len(list(moved_sits_dir.glob('SEPAL_*_NDVI_*.vrt'))), 16)
        self.assert_pixels(moved_sits_dir / 'SEPAL_0000000000-0000000000_NDVI_2026-07-01.vrt', '2026-07-01', 11)
        self.assert_pixels(moved_sits_dir / 'SEPAL_0000000512-0000000512_NDVI_2026-10-10.vrt', '2026-10-10', 142)

    def test_sits_files_still_read_once_moved_whatever_characters_the_export_path_holds(self):
        self.directory = self.directory / 'forêt & "eau" <2026>'
        self.directory.mkdir()
        self.write_chunks(separators=('-', '-'))

        stacker.stack_time_series(str(self.directory), 'ndvi', str(self.directory / 'sits'))

        moved_sits_dir = self.move_export() / 'sits'
        self.assert_pixels(moved_sits_dir / 'SEPAL_0000000512-0000000512_NDVI_2026-10-10.vrt', '2026-10-10', 142)

    def test_preserves_float_regression_pixels_through_vrt_stacking(self):
        self.write_chunks(separators=(None, None), data_type=gdal.GDT_Float32,
                          values=[0.125, -1.8755, 40000.75, 0.1255])

        stacker.stack_time_series(str(self.directory), require_floating_point=True)

        dataset = gdal.Open(str(self.directory / 'stack.vrt'))
        for index, expected in enumerate([0.125, -1.8755, 40000.75, 0.1255], start=1):
            band = dataset.GetRasterBand(index)
            self.assertEqual(band.DataType, gdal.GDT_Float32)
            for value in struct.unpack('=4f', band.ReadRaster()):
                self.assertAlmostEqual(value, expected, places=6)

    def test_refuses_mixed_chunk_types_before_writing_vrts(self):
        self.write_chunks(separators=(None, None), data_types=[gdal.GDT_Float32, gdal.GDT_Float64])

        with self.assertRaisesRegex(ValueError, 'Incompatible regression chunk types'):
            stacker.stack_time_series(str(self.directory), require_floating_point=True)

        self.assertFalse(list(self.directory.glob('tile-*')))
        self.assertFalse((self.directory / 'stack.vrt').exists())

    def test_refuses_integer_regression_chunks(self):
        self.write_chunks(separators=(None, None))

        with self.assertRaisesRegex(ValueError, 'Regression chunks must be floating point'):
            stacker.stack_time_series(str(self.directory), require_floating_point=True)

        self.assertFalse((self.directory / 'stack.vrt').exists())

    def test_preserves_valid_zero_and_masks_only_nodata_in_ratio_stacks_and_sits(self):
        nodata = -(2 ** 31)
        pixels = (0, nodata, 33979, -33979.5)
        self.write_chunks(separators=(None, None), data_type=gdal.GDT_Float64, values=[pixels] * 4,
                          nodata_values=[nodata, nodata])
        sits_dir = self.directory / 'sits'

        stacker.stack_time_series(str(self.directory), 'ratio_HH_HV', str(sits_dir), expected_nodata=nodata)

        for path, index in [
                (self.directory / 'tile-0000000000-0000000000' / 'stack.vrt', 4),
                (self.directory / 'stack.vrt', 4),
                (sits_dir / 'SEPAL_0000000000-0000000000_RATIO-HH-HV_2026-10-10.vrt', 1)]:
            with self.subTest(path=path):
                dataset = gdal.Open(str(path))
                band = dataset.GetRasterBand(index)
                self.assertEqual(band.DataType, gdal.GDT_Float64)
                self.assertEqual(band.GetNoDataValue(), nodata)
                self.assertEqual(struct.unpack('=4d', band.ReadRaster()), pixels)
                self.assertEqual(band.GetMaskBand().ReadRaster(), bytes((255, 0, 255, 255)))

    def test_masks_only_the_marker_of_regression_chunks_widened_to_double_given_on_the_command_line(self):
        nodata = -1e39
        pixels = (0.0, nodata, 0.125, -1875.5)
        self.write_chunks(separators=(None, None), data_type=gdal.GDT_Float64, values=[pixels] * 4,
                          nodata_values=[nodata, nodata])

        subprocess.run([sys.executable, spec.origin, str(self.directory), '--require-floating-point',
                        f'--expected-nodata={nodata}'], check=True, capture_output=True)

        dataset = gdal.Open(str(self.directory / 'stack.vrt'))
        band = dataset.GetRasterBand(4)
        self.assertEqual(band.GetNoDataValue(), nodata)
        self.assertEqual(struct.unpack('=4d', band.ReadRaster()), pixels)
        self.assertEqual(band.GetMaskBand().ReadRaster(), bytes((255, 0, 255, 255)))

    def test_refuses_legacy_ratio_chunks_with_no_nodata_when_the_marker_is_required(self):
        nodata = -(2 ** 31)
        self.write_chunks(separators=(None, None), data_type=gdal.GDT_Int32, nodata_values=[nodata, None])

        with self.assertRaisesRegex(ValueError, 'Expected NoData -2147483648'):
            stacker.stack_time_series(str(self.directory), expected_nodata=nodata)

        self.assertFalse(list(self.directory.glob('tile-*')))
        self.assertFalse((self.directory / 'stack.vrt').exists())

    def move_export(self):
        moved = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, moved)
        shutil.move(self.directory, moved / 'export')
        self.directory.mkdir()
        return moved / 'export'

    def assert_pixels(self, path, date, value):
        dataset = gdal.Open(str(path))
        self.assertIsNotNone(dataset)
        self.assertEqual(dataset.RasterCount, 1)
        band = dataset.GetRasterBand(1)
        self.assertEqual(band.GetDescription(), date)
        self.assertEqual(struct.unpack('=4H', band.ReadRaster()), (value,) * 4)

    def assert_chipped_stack(self):
        self.assert_stack(
            width=4, height=4,
            pixels=[
                (11, 11, 21, 21, 11, 11, 21, 21, 31, 31, 41, 41, 31, 31, 41, 41),
                (12, 12, 22, 22, 12, 12, 22, 22, 32, 32, 42, 42, 32, 32, 42, 42),
                (111, 111, 121, 121, 111, 111, 121, 121, 131, 131, 141, 141, 131, 131, 141, 141),
                (112, 112, 122, 122, 112, 112, 122, 122, 132, 132, 142, 142, 132, 132, 142, 142)
            ],
            tile_count=4
        )

    def assert_stack(self, width, height, pixels, tile_count):
        dates = ['2026-07-01', '2026-08-01', '2026-10-01', '2026-10-10']
        self.assertEqual((self.directory / 'dates.csv').read_text().splitlines(), dates)
        self.assertEqual(len(list(self.directory.glob('tile-*/stack.vrt'))), tile_count)
        dataset = gdal.Open(str(self.directory / 'stack.vrt'))
        self.assertIsNotNone(dataset)
        self.assertEqual((dataset.RasterXSize, dataset.RasterYSize), (width, height))
        self.assertEqual(dataset.RasterCount, 4)
        for index, (date, expected) in enumerate(zip(dates, pixels), start=1):
            band = dataset.GetRasterBand(index)
            self.assertEqual(band.GetDescription(), date)
            self.assertEqual(band.GetNoDataValue(), 0)
            actual = struct.unpack('=' + 'H' * width * height, band.ReadRaster())
            self.assertEqual(actual, expected)

    def write_chunks(self, separators, data_type=gdal.GDT_UInt16, data_types=None, values=None, nodata_values=None):
        chunks = [
            ('2026-07-01_2026-10-01', ['2026-07-01', '2026-08-01']),
            ('2026-10-01_2026-10-20', ['2026-10-01', '2026-10-10'])
        ]
        projection = osr.SpatialReference()
        projection.ImportFromEPSG(4326)
        for chunk_index, ((chunk_name, dates), separator) in enumerate(zip(chunks, separators)):
            chunk_dir = self.directory / ('chunk-' + chunk_name)
            chunk_dir.mkdir()
            chips = [(0, 0)] if separator is None else [(0, 0), (0, 512), (512, 0), (512, 512)]
            for chip_index, (row, column) in enumerate(chips):
                suffix = '' if separator is None else f'{separator}{row:010d}-{column:010d}'
                path = chunk_dir / f'TIME_SERIES_EXPORT_0_{chunk_name}{suffix}.tif'
                current_type = data_types[chunk_index] if data_types else data_type
                dataset = gdal.GetDriverByName('GTiff').Create(str(path), 2, 2, 2, current_type)
                dataset.SetProjection(projection.ExportToWkt())
                dataset.SetGeoTransform((column // 256, 1, 0, 4 - row // 256, 0, -1))
                for band_index, date in enumerate(dates, start=1):
                    band = dataset.GetRasterBand(band_index)
                    band.SetDescription(date)
                    if nodata_values and nodata_values[chunk_index] is not None:
                        band.SetNoDataValue(nodata_values[chunk_index])
                    value = values[chunk_index * 2 + band_index - 1] if values else chunk_index * 100 + (chip_index + 1) * 10 + band_index
                    pixels = value if isinstance(value, tuple) else (value,) * 4
                    fmt = {gdal.GDT_Float32: 'f', gdal.GDT_Float64: 'd', gdal.GDT_Int32: 'i', gdal.GDT_UInt16: 'H'}[current_type]
                    band.WriteRaster(0, 0, 2, 2, struct.pack('=4' + fmt, *pixels))
                dataset = None


if __name__ == '__main__':
    unittest.main()
