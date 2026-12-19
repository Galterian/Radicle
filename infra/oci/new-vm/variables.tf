# Variables of a new chaosD6 OCI seed (infra/oci/new-vm/). The repos (RIDs), alias and hostname go to new-seed.sh, not here.
variable "oci_profile" {
  type        = string
  default     = "DEFAULT"
  description = "Profile section inside ~/.oci/config to drive the deploy with."
}

variable "region" {
  type        = string
  default     = "eu-frankfurt-1"
  description = "OCI region. Overrides whatever ~/.oci/config has."
}

variable "compartment_ocid" {
  type        = string
  description = "Compartment to deploy into. Root compartment = your tenancy OCID."
}

variable "ssh_public_key" {
  type        = string
  description = "SSH public key (one line) authorised on the VM's ubuntu user. The paired `terraform apply` reads this from terraform.tfvars."
}

variable "ocpus" {
  type        = number
  default     = 4
  description = "A1.Flex OCPUs. Always Free quota: 4 across your Ampere fleet. The 8B needs the full 4 / 24 GB shape."
}

variable "memory_gb" {
  type        = number
  default     = 24
  description = "A1.Flex memory in GB. Always Free quota: 24 across your Ampere fleet. llm-setup.sh --big refuses below 20."
}

variable "boot_volume_gb" {
  type        = number
  default     = 100
  description = "Boot volume size in GB. Default 100: the comics (~1.3 GB), the media repo, both models (~6.5 GB) and Radicle storage, inside the 200 GB free quota."
}

variable "gossip_port" {
  type        = number
  default     = 8776
  description = "Radicle gossip (TCP). Added to the VCN security list."
}

variable "p2p_port" {
  type        = number
  default     = 4001
  description = "libp2p (TCP) for an always-on peer on the seed (optional). Added to the VCN security list."
}

variable "display_name" {
  type        = string
  default     = "chaosd6-new-seed"
  description = "VM display name shown in the OCI console."
}

variable "ad_index" {
  type        = number
  default     = 0
  description = "Which availability domain of the region (0 = the first). Free A1 is often out of capacity in one: try the next."
}
