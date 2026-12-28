// Hapus latar belakang dengan Vision (subject lifting). swift cutout.swift <inDir> <outDir>
import Foundation
import Vision
import CoreImage
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
let inDir = URL(fileURLWithPath: args[1])
let outDir = URL(fileURLWithPath: args[2])
try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
let ctx = CIContext()

let files = try FileManager.default.contentsOfDirectory(atPath: inDir.path).filter { $0.hasSuffix(".jpg") }.sorted()
for f in files {
  let url = inDir.appendingPathComponent(f)
  guard let ci = CIImage(contentsOf: url, options: [.applyOrientationProperty: true]) else { print("\(f): gagal baca"); continue }
  let req = VNGenerateForegroundInstanceMaskRequest()
  let handler = VNImageRequestHandler(ciImage: ci)
  do {
    try handler.perform([req])
    guard let obs = req.results?.first, !obs.allInstances.isEmpty else { print("\(f): tidak ada objek"); continue }
    let buf = try obs.generateMaskedImage(ofInstances: obs.allInstances, from: handler, croppedToInstancesExtent: false)
    let out = CIImage(cvPixelBuffer: buf)
    let dst = outDir.appendingPathComponent(f.replacingOccurrences(of: ".jpg", with: ".png"))
    try ctx.writePNGRepresentation(of: out, to: dst, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
    print("\(f): \(obs.allInstances.count) objek")
  } catch {
    print("\(f): error \(error)")
  }
}
