# A NEW chaosD6 OCI seed (install-oci.sh with no host, 2026-12-19). Its own state here in infra/oci/new-vm/ — never
# infra/oci/terraform.tfstate, which is the RUNNING seed's (a terraform apply from that could change that VM).
terraform {
  required_version = ">= 1.5"
  required_providers {
    oci = { source = "oracle/oci", version = ">= 5.30" }
  }
}

provider "oci" {
  config_file_profile = var.oci_profile
  region              = var.region
}

# ----- lookups -----
data "oci_identity_availability_domains" "ads" {
  compartment_id = var.compartment_ocid
}

# Canonical ARM64 Ubuntu 22.04 image for Ampere (A1.Flex).
data "oci_core_images" "ubuntu_arm" {
  compartment_id           = var.compartment_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "22.04"
  shape                    = "VM.Standard.A1.Flex"
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

locals {
  # the availability domain: ad_index (install-oci.sh tries the next one on "Out of host capacity")
  ad_name     = data.oci_identity_availability_domains.ads.availability_domains[min(var.ad_index, length(data.oci_identity_availability_domains.ads.availability_domains) - 1)].name
  image_id    = data.oci_core_images.ubuntu_arm.images[0].id
  # minimal: firewall + packages; seed-provision.sh (new-seed.sh) does the rest over ssh
  cloud_init  = templatefile("${path.module}/cloud-init.yaml", {
    gossip_port = var.gossip_port
    p2p_port    = var.p2p_port
  })
}

# ----- network -----
resource "oci_core_vcn" "vcn" {
  compartment_id = var.compartment_ocid
  cidr_blocks    = ["10.42.0.0/16"]
  display_name   = "chaosd6-new-seed-vcn"
  dns_label      = "chaosd6new"
}

resource "oci_core_internet_gateway" "igw" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.vcn.id
  display_name   = "chaosd6-new-seed-igw"
}

resource "oci_core_route_table" "rt" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.vcn.id
  display_name   = "chaosd6-new-seed-rt"
  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.igw.id
  }
}

resource "oci_core_security_list" "sl" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.vcn.id
  display_name   = "chaosd6-new-seed-sl"

  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all"
  }

  # SSH — tighten source if you want.
  ingress_security_rules {
    protocol = "6" # TCP
    source   = "0.0.0.0/0"
    tcp_options {
      min = 22
      max = 22
    }
  }
  # Radicle gossip.
  ingress_security_rules {
    protocol = "6"
    source   = "0.0.0.0/0"
    tcp_options {
      min = var.gossip_port
      max = var.gossip_port
    }
  }
  # 443 / 80: caddy (TLS + Let's Encrypt). radicle-httpd, the models, the gate, the peer stay on 127.0.0.1.
  ingress_security_rules {
    protocol = "6"
    source   = "0.0.0.0/0"
    tcp_options {
      min = 443
      max = 443
    }
  }
  ingress_security_rules {
    protocol = "6"
    source   = "0.0.0.0/0"
    tcp_options {
      min = 80
      max = 80
    }
  }
  # libp2p (TCP) for an always-on peer on the seed (optional; the seed itself needs 22, 80, 443 and the gossip port).
  ingress_security_rules {
    protocol = "6"
    source   = "0.0.0.0/0"
    tcp_options {
      min = var.p2p_port
      max = var.p2p_port
    }
  }
}

resource "oci_core_subnet" "sn" {
  compartment_id    = var.compartment_ocid
  vcn_id            = oci_core_vcn.vcn.id
  cidr_block        = "10.42.1.0/24"
  display_name      = "chaosd6-new-seed-sn"
  dns_label         = "pub"
  route_table_id    = oci_core_route_table.rt.id
  security_list_ids = [oci_core_security_list.sl.id]
}

# ----- VM -----
resource "oci_core_instance" "seeder" {
  availability_domain = local.ad_name
  compartment_id      = var.compartment_ocid
  display_name        = var.display_name
  shape               = "VM.Standard.A1.Flex"
  shape_config {
    ocpus         = var.ocpus
    memory_in_gbs = var.memory_gb
  }
  create_vnic_details {
    subnet_id        = oci_core_subnet.sn.id
    assign_public_ip = true
    hostname_label   = "seed"
  }
  source_details {
    source_type = "image"
    source_id   = local.image_id
    boot_volume_size_in_gbs = var.boot_volume_gb
  }
  metadata = {
    ssh_authorized_keys = var.ssh_public_key
    user_data           = base64encode(local.cloud_init)
  }
  preserve_boot_volume = false
}

# ----- outputs -----
output "availability_domains" {
  value       = length(data.oci_identity_availability_domains.ads.availability_domains)
  description = "How many availability domains the region has (ad_index 0 .. this - 1)."
}

output "public_ip" {
  value       = oci_core_instance.seeder.public_ip
  description = "Public IP of the seeder VM. The new chaosD6 seed."
}

output "sslip_hostname" {
  value       = replace(oci_core_instance.seeder.public_ip, ".", "-") == "" ? "" : "${replace(oci_core_instance.seeder.public_ip, ".", "-")}.sslip.io"
  description = "sslip.io hostname resolving to the public IP (Let's Encrypt-friendly)."
}

output "ssh_command" {
  value = "ssh -i infra/oci/new-vm/keys/oci_seeder ubuntu@${oci_core_instance.seeder.public_ip}"
}

output "libp2p_addr" {
  value       = "/ip4/${oci_core_instance.seeder.public_ip}/tcp/${var.p2p_port}"
  description = "Append '/p2p/<peer id>' of a peer that listens there."
}

output "radicle_gossip_addr" {
  value       = "${oci_core_instance.seeder.public_ip}:${var.gossip_port}"
  description = "Append '<nid>@<this>' to preferredSeeds / node.connect after first boot (nid printed via SSH)."
}
